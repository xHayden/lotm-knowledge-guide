export const minimumComponentKindReplayRuns = 3;

export interface ComponentKindReplayAttempt {
  key: string;
  run: number;
  issues: string[];
}

export interface ComponentKindReplayArguments {
  runs: number;
  caseKeys: string[] | undefined;
}

export function parseComponentKindReplayRuns(raw: string | undefined) {
  const runs = raw === undefined ? minimumComponentKindReplayRuns : Number(raw);
  if (!Number.isSafeInteger(runs) || runs < minimumComponentKindReplayRuns) {
    throw new Error("COMPONENT_KIND_REPLAY_RUNS_BELOW_MINIMUM");
  }
  return runs;
}

export function parseComponentKindReplayArguments(
  args: readonly string[],
): ComponentKindReplayArguments {
  let rawRuns: string | undefined;
  const caseKeys: string[] = [];
  const argumentStart = args[0] === "--" ? 1 : 0;
  for (let index = argumentStart; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument !== "--runs" && argument !== "--case") {
      throw new Error(`COMPONENT_KIND_REPLAY_ARGUMENT_UNKNOWN:${argument}`);
    }
    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(
        `COMPONENT_KIND_REPLAY_ARGUMENT_VALUE_MISSING:${argument}`,
      );
    }
    index += 1;
    if (argument === "--runs") {
      if (rawRuns !== undefined) {
        throw new Error("COMPONENT_KIND_REPLAY_RUNS_DUPLICATE");
      }
      rawRuns = value;
    } else {
      caseKeys.push(value);
    }
  }
  return {
    runs: parseComponentKindReplayRuns(rawRuns),
    caseKeys: caseKeys.length > 0 ? caseKeys : undefined,
  };
}

export function selectComponentKindReplayCaseKeys(input: {
  availableCaseKeys: readonly string[];
  requestedCaseKeys: readonly string[] | undefined;
}) {
  if (input.requestedCaseKeys === undefined) {
    return [...input.availableCaseKeys];
  }
  if (input.requestedCaseKeys.length === 0) {
    throw new Error("COMPONENT_KIND_REPLAY_CASE_EMPTY");
  }
  const available = new Set(input.availableCaseKeys);
  const requested = new Set<string>();
  for (const key of input.requestedCaseKeys) {
    if (!available.has(key)) {
      throw new Error(`COMPONENT_KIND_REPLAY_CASE_UNKNOWN:${key}`);
    }
    if (requested.has(key)) {
      throw new Error(`COMPONENT_KIND_REPLAY_CASE_DUPLICATE:${key}`);
    }
    requested.add(key);
  }
  return input.availableCaseKeys.filter((key) => requested.has(key));
}

export function componentKindReplayMatrixIssues(input: {
  keys: readonly string[];
  runs: number;
  attempts: readonly ComponentKindReplayAttempt[];
}) {
  const issues: string[] = [];
  if (input.attempts.length === 0) {
    return ["no replay attempts completed"];
  }
  for (const key of input.keys) {
    for (let run = 1; run <= input.runs; run += 1) {
      const matches = input.attempts.filter(
        (attempt) => attempt.key === key && attempt.run === run,
      );
      if (matches.length !== 1) {
        issues.push(`${key} run ${run} completed ${matches.length} times`);
        continue;
      }
      issues.push(
        ...matches[0]!.issues.map(
          (issue) => `${key} run ${run}: ${issue}`,
        ),
      );
    }
  }
  const expectedKeys = new Set(input.keys);
  for (const attempt of input.attempts) {
    if (!expectedKeys.has(attempt.key)) {
      issues.push(`unexpected replay key ${attempt.key}`);
    } else if (attempt.run < 1 || attempt.run > input.runs) {
      issues.push(`unexpected replay run ${attempt.key} run ${attempt.run}`);
    }
  }
  return issues;
}
