import { describe, expect, it } from "vitest";
import { createModelUsageLedger } from "./model-usage";

function usage(
  operation: string,
  inputTokens: number,
  outputTokens: number,
) {
  return {
    operation,
    endpoint: "chat" as const,
    model: "test-model",
    inputTokens,
    outputTokens,
    durationMs: 10,
  };
}

describe("model usage ledger", () => {
  it("attributes every call inside a chapter scope to that chapter", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const ledger = createModelUsageLedger({
      emit: (line) => lines.push(line),
    });

    await ledger.scopeChapter(7, async () => {
      ledger.observe(usage("extract:observations", 100, 10));
    });
    ledger.observe(usage("editorial:planner-summary-content", 50, 5));

    expect(lines).toEqual([
      expect.objectContaining({
        stage: "model_usage",
        chapter: 7,
        operation: "extract:observations",
        inputTokens: 100,
        outputTokens: 10,
      }),
      expect.objectContaining({
        stage: "model_usage",
        chapter: null,
        operation: "editorial:planner-summary-content",
      }),
    ]);
  });

  it("keeps chapter attribution correct across interleaved scopes", async () => {
    const lines: Array<Record<string, unknown>> = [];
    const ledger = createModelUsageLedger({
      emit: (line) => lines.push(line),
    });

    await Promise.all([
      ledger.scopeChapter(1, async () => {
        await Promise.resolve();
        ledger.observe(usage("identity_review", 10, 1));
      }),
      ledger.scopeChapter(2, async () => {
        ledger.observe(usage("identity_review", 20, 2));
      }),
    ]);

    expect(
      lines.map((line) => [line.chapter, line.inputTokens]),
    ).toEqual(
      expect.arrayContaining([
        [1, 10],
        [2, 20],
      ]),
    );
  });

  it("totals the run by operation, heaviest first", () => {
    const ledger = createModelUsageLedger({ emit: () => {}, trace: false });

    ledger.observe(usage("extract:observations", 100, 10));
    ledger.observe(usage("extract:observations", 200, 20));
    ledger.observe(usage("identity_review", 1_000, 40));

    expect(ledger.report()).toEqual({
      calls: 3,
      inputTokens: 1_300,
      outputTokens: 70,
      durationMs: 30,
      operations: [
        {
          operation: "identity_review",
          calls: 1,
          inputTokens: 1_000,
          outputTokens: 40,
          durationMs: 10,
        },
        {
          operation: "extract:observations",
          calls: 2,
          inputTokens: 300,
          outputTokens: 30,
          durationMs: 20,
        },
      ],
    });
  });

  it("marks model-call memo hits without counting them as model work", () => {
    const lines: Array<Record<string, unknown>> = [];
    const ledger = createModelUsageLedger({
      emit: (line) => lines.push(line),
    });

    ledger.observe({ ...usage("identity_review", 0, 0), memoHit: true });
    ledger.observe(usage("identity_review", 10, 1));

    expect(ledger.report()).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 1 });
    expect(lines).toEqual([
      expect.objectContaining({ stage: "model_usage", memoHit: true, inputTokens: 0, outputTokens: 0 }),
      expect.not.objectContaining({ memoHit: true }),
    ]);
  });

  it("emits one run summary carrying its command context", () => {
    const lines: Array<Record<string, unknown>> = [];
    const ledger = createModelUsageLedger({
      emit: (line) => lines.push(line),
      trace: false,
    });

    ledger.observe(usage("component_review", 10, 1));
    ledger.reportRun({ command: "complete" });

    expect(lines).toEqual([
      expect.objectContaining({
        stage: "model_usage_run",
        command: "complete",
        calls: 1,
        inputTokens: 10,
        outputTokens: 1,
      }),
    ]);
  });
});
