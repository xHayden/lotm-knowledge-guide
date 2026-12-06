import { AsyncLocalStorage } from "node:async_hooks";
import { auditScope } from "@lotm/llm/audit";
import {
  setModelActivityObserver,
  setModelUsageObserver,
  type ModelActivityEvent,
  type ModelUsageEvent,
} from "@lotm/llm";

/**
 * Token accounting for one process. The transport reports the counts the
 * model returned for every request it actually made; this ledger attributes
 * each one to the chapter and stage that asked for the work and writes it to
 * the run log.
 *
 * The per-call `model_usage` lines are the record. The run summary is a
 * convenience aggregate over them, and `pnpm audit:usage` recomputes any
 * other grouping from the same lines.
 *
 * Only cold cache misses reach the model, so a warm re-run reports fewer
 * tokens than the corpus cost to build. Failed and retried attempts are
 * counted because they were paid for.
 *
 * This is observation. It never decides, publishes, or repairs anything.
 */
export interface ModelUsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
}

export interface ModelUsageOperationTotals extends ModelUsageTotals {
  operation: string;
}

export interface ModelUsageReport extends ModelUsageTotals {
  operations: ModelUsageOperationTotals[];
}

type UsageLine = Record<string, unknown>;

function emptyTotals(): ModelUsageTotals {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    durationMs: 0,
  };
}

function addUsage(totals: ModelUsageTotals, event: ModelUsageEvent) {
  totals.calls += 1;
  totals.inputTokens += event.inputTokens;
  totals.outputTokens += event.outputTokens;
  totals.durationMs += event.durationMs;
}

function writeLine(line: UsageLine) {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

export function createModelUsageLedger(
  options: {
    emit?: (line: UsageLine) => void;
    /** Per-call lines. The run summary always emits. */
    trace?: boolean;
  } = {},
) {
  const emit = options.emit ?? writeLine;
  const trace = options.trace ?? true;
  const chapterScope = new AsyncLocalStorage<number>();
  const runTotals = emptyTotals();
  const byOperation = new Map<string, ModelUsageTotals>();

  const observe = (event: ModelUsageEvent) => {
    const chapter = chapterScope.getStore() ?? null;
    if (event.memoHit) {
      // A memo hit made no model call: mark it for timing, count no work.
      if (trace) {
        emit({
          stage: "model_usage",
          chapter,
          operation: event.operation,
          endpoint: event.endpoint,
          model: event.model,
          inputTokens: 0,
          outputTokens: 0,
          durationMs: event.durationMs,
          memoHit: true,
          at: new Date().toISOString(),
        });
      }
      return;
    }
    addUsage(runTotals, event);
    let operationTotals = byOperation.get(event.operation);
    if (!operationTotals) {
      operationTotals = emptyTotals();
      byOperation.set(event.operation, operationTotals);
    }
    addUsage(operationTotals, event);
    if (!trace) return;
    emit({
      stage: "model_usage",
      chapter,
      operation: event.operation,
      endpoint: event.endpoint,
      model: event.model,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      durationMs: event.durationMs,
      at: new Date().toISOString(),
    });
  };

  const observeActivity = (event: ModelActivityEvent) => {
    if (!trace) return;
    const chapter = chapterScope.getStore() ?? null;
    if (event.type === "call_start") {
      emit({
        stage: "model_call_start",
        chapter,
        operation: event.operation,
        endpoint: event.endpoint,
        model: event.model,
        at: new Date().toISOString(),
      });
      return;
    }
    if (event.type === "attempt_end") {
      // The terminal record a failed attempt used to lack: elapsed time and a
      // classified cause, so timeout/retry cost is now measurable per chapter.
      emit({
        stage: "model_attempt",
        chapter,
        operation: event.operation,
        endpoint: event.endpoint,
        model: event.model,
        elapsedMs: event.elapsedMs,
        outcome: event.outcome,
        failureCode: event.failureCode,
        failureClass: event.failureClass,
        at: new Date().toISOString(),
      });
      return;
    }
    emit({
      stage: "model_stream",
      chapter,
      operation: event.operation,
      model: event.model,
      outputChars: event.outputChars,
      elapsedMs: event.elapsedMs,
      at: new Date().toISOString(),
    });
  };

  return {
    observe,
    observeActivity,
    install() {
      setModelUsageObserver(observe);
      setModelActivityObserver(observeActivity);
    },
    uninstall() {
      setModelUsageObserver(null);
      setModelActivityObserver(null);
    },
    /**
     * Attribute every model call made inside `run` to this chapter. The scope
     * is repeatable and nestable so a stage can wrap only the work that
     * actually calls a model.
     */
    scopeChapter<Output>(
      chapter: number,
      run: () => Promise<Output>,
    ): Promise<Output> {
      return chapterScope.run(chapter, () => auditScope({ context: { chapter } }, run));
    },
    report(): ModelUsageReport {
      return {
        ...runTotals,
        operations: [...byOperation.entries()]
          .map(([operation, totals]) => ({ operation, ...totals }))
          .sort(
            (left, right) =>
              right.inputTokens + right.outputTokens -
                (left.inputTokens + left.outputTokens) ||
              left.operation.localeCompare(right.operation),
          ),
      };
    },
    reportRun(context: Record<string, unknown> = {}) {
      emit({
        stage: "model_usage_run",
        ...context,
        ...this.report(),
        at: new Date().toISOString(),
      });
    },
  };
}

export type ModelUsageLedger = ReturnType<
  typeof createModelUsageLedger
>;

/**
 * One ledger per compiler process. Stages attribute chapters through it; the
 * CLI installs it and reports the run total.
 */
export const modelUsageLedger = createModelUsageLedger();
