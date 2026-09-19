import {
  isRetryableModelFailure,
  modelOperationMaxRetries,
  retryTransientModelOperation,
  type ChatModelProvider,
} from "./ollama";

interface FocusedModelOperationInput<Output> {
  operation: string;
  attempt: (retryIndex: number) => Promise<Output>;
  isDecisionValidationFailure: (error: unknown) => boolean;
  wrapExhaustedFailure?: (cause: unknown) => Error;
  timeoutMaxRetries?: number;
}

// These scalar decisions have a small, strict JSON response. In the cold local
// replay, Gemma with thinking enabled exhausted the 2,048-token ceiling before
// a usable response on every independent seed. Disable thinking only for the
// affected Ollama path, and size the first attempt for the bounded maximum
// visible evidence wire. Retain the existing Gateway reasoning policy, which
// this local replay cannot test.
export function focusedModelGenerationContract(provider: ChatModelProvider) {
  return Object.freeze({
    think: provider === "vercel-ai-gateway" ? ("high" as const) : false,
    numPredict: 8_192,
    maxRepairs: 1,
    maxRetries: 0,
  });
}

export function focusedDecisionRepairFeedback(
  code: string,
  instruction?: string,
) {
  return (
    "Repair the preceding answer. It failed deterministic supplied-source " +
    `validation with code ${code}. ` +
    (instruction ? `${instruction} ` : "") +
    "Correct only that failure, then return " +
    "one JSON object satisfying the response schema."
  );
}

/**
 * Own one retry group around transport, schema, and source validation.
 * Callers must validate model-independent input boundaries before entering.
 */
export async function retryFocusedModelOperation<Output>(
  input: FocusedModelOperationInput<Output>,
): Promise<Output> {
  try {
    return await retryTransientModelOperation(input.attempt, {
      operation: input.operation,
      maxRetries: modelOperationMaxRetries,
      timeoutMaxRetries: input.timeoutMaxRetries,
      isRetryable: (error) =>
        input.isDecisionValidationFailure(error) ||
        isRetryableModelFailure(error),
    });
  } catch (cause) {
    if (input.wrapExhaustedFailure) {
      throw input.wrapExhaustedFailure(cause);
    }
    throw cause;
  }
}
