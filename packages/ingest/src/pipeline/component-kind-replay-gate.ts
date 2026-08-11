import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getConfig } from "../config";
import { reviewAcceptedIdentityComponentKinds } from "./component-kind-review";
import {
  assertComponentKindReplayCaseSet,
  componentKindReplayCases,
  type ComponentKindReplayCase,
} from "./component-kind-replay-cases";
import { scoreComponentKindReplay } from "./component-kind-replay-contracts";
import {
  componentKindReplayMatrixIssues,
  parseComponentKindReplayRuns,
  selectComponentKindReplayCaseKeys,
  type ComponentKindReplayAttempt,
} from "./component-kind-replay-policy";

function causalFailureMessages(error: unknown) {
  const messages: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    messages.push(current.message);
    current = current.cause;
  }
  return messages.length > 0 ? messages : ["UNKNOWN"];
}

async function withColdKindReviewCache<T>(run: (root: URL) => Promise<T>) {
  const directory = await mkdtemp(join(tmpdir(), "lotm-component-kind-replay-"));
  const root = pathToFileURL(`${directory}/`);
  try {
    return await run(root);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

async function runComponentKindReplayAttempt(
  replay: ComponentKindReplayCase,
  run: number,
): Promise<ComponentKindReplayAttempt> {
  let issues: string[];
  const invalidOutputs: string[] = [];
  try {
    issues = await withColdKindReviewCache(async (cacheRoot) => {
      const result = await reviewAcceptedIdentityComponentKinds({
        config: {
          ...getConfig(),
          LLM_CHAT_PROVIDER: "ollama",
        },
        partition: replay.partition,
        cacheDirectory: new URL("kind/", cacheRoot),
        onInvalidOutput: (event) =>
          invalidOutputs.push(
            JSON.stringify({
              seed: event.seed,
              repairAttempt: event.repairAttempt,
              content: event.content,
              error:
                event.error instanceof Error
                  ? event.error.message
                  : String(event.error),
            }),
          ),
      });
      return scoreComponentKindReplay(replay, result);
    });
  } catch (error) {
    issues = [
      `threw ${causalFailureMessages(error).join(" <- ")}`,
      ...invalidOutputs.map((output) => `invalid output ${output}`),
    ];
  }
  return { key: replay.key, run, issues };
}

export function componentKindReplayCaseKeys() {
  const cases = componentKindReplayCases();
  assertComponentKindReplayCaseSet(cases);
  return cases.map((replay) => replay.key);
}

export async function runComponentKindReplayGate(
  runs: number,
  requestedCaseKeys?: readonly string[],
) {
  const validatedRuns = parseComponentKindReplayRuns(String(runs));
  const cases = componentKindReplayCases();
  assertComponentKindReplayCaseSet(cases);
  const keys = selectComponentKindReplayCaseKeys({
    availableCaseKeys: cases.map((replay) => replay.key),
    requestedCaseKeys,
  });
  const selectedKeys = new Set(keys);
  const attempts: ComponentKindReplayAttempt[] = [];
  for (let run = 1; run <= validatedRuns; run += 1) {
    for (const replay of cases) {
      if (!selectedKeys.has(replay.key)) continue;
      attempts.push(await runComponentKindReplayAttempt(replay, run));
    }
    process.stdout.write(
      `${JSON.stringify({
        stage: "component_kind_replay",
        run,
        attempts: attempts.filter((attempt) => attempt.run === run),
      })}\n`,
    );
  }
  const issues = componentKindReplayMatrixIssues({
    keys,
    runs: validatedRuns,
    attempts,
  });
  process.stdout.write(
    `${JSON.stringify({
      stage: "component_kind_replay_complete",
      runs: validatedRuns,
      passed: issues.length === 0,
      issues,
    })}\n`,
  );
  return issues.length === 0;
}
