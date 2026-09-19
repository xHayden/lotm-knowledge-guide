import { describe, expect, it } from "vitest";
import {
  createTelemetryAggregator,
  estimateCostUsd,
  formatDuration,
  formatTokens,
  formatUsd,
  publicTelemetryLine,
  type PricingMap,
} from "./telemetry";

const pricing: PricingMap = {
  "openai/gpt-5.6-luna": { input: 0.2, output: 1.2 },
  "qwen3-embedding:8b": { input: 0, output: 0 },
};

const usageLine = JSON.stringify({
  stage: "model_usage",
  chapter: 1,
  operation: "extract:entities_aliases",
  endpoint: "chat",
  model: "openai/gpt-5.6-luna",
  inputTokens: 4269,
  outputTokens: 16384,
  durationMs: 133045,
});

const retryLine = JSON.stringify({
  stage: "model_retry",
  operation: "structured_chat",
  failureCode: "OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED",
  retry: 1,
  maxRetries: 3,
});

describe("createTelemetryAggregator", () => {
  it("keeps incidental telemetry from replacing the current chapter phase", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(JSON.stringify({ chapter: 1, stage: "extract", pass: "inventory", state: "running" }), 1000);
    aggregator.applyLine(JSON.stringify({ stage: "prompt_composition", phase: "entities_aliases", cacheHit: false }), 2000);
    aggregator.applyLine(JSON.stringify({ chapter: 1, stage: "entity_resolution_decision_signals", count: 3 }), 3000);
    expect(aggregator.snapshot().currentPhase).toMatchObject({ chapter: 1, stage: "extract", pass: "inventory", startedAtMs: 1000 });
  });

  it("replays a reconnect from zero without duplicating usage", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(usageLine, 1000);
    aggregator.reset();
    aggregator.applyLine(usageLine, 2000);
    expect(aggregator.snapshot().totals.calls).toBe(1);
  });
  it("aggregates model usage into totals, operations, and chapters", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(usageLine, 1_000);
    aggregator.applyLine(usageLine, 2_000);

    const snapshot = aggregator.snapshot();
    expect(snapshot.totals.calls).toBe(2);
    expect(snapshot.totals.inputTokens).toBe(8_538);
    expect(snapshot.totals.outputTokens).toBe(32_768);
    expect(snapshot.totals.durationMs).toBe(266_090);
    expect(snapshot.operations).toHaveLength(1);
    expect(snapshot.operations[0]!.operation).toBe(
      "extract:entities_aliases",
    );
    expect(snapshot.operations[0]!.models).toEqual([
      "openai/gpt-5.6-luna",
    ]);
    expect(snapshot.chapters).toEqual([
      expect.objectContaining({ chapter: 1, calls: 2 }),
    ]);
    expect(snapshot.lastUsageAtMs).toBe(2_000);
  });

  it("computes pace from consecutive chapter starts", () => {
    const aggregator = createTelemetryAggregator(pricing);
    const chapterLine = (chapter: number) =>
      JSON.stringify({
        stage: "model_usage",
        chapter,
        operation: "extract:observations",
        model: "qwen3-embedding:8b",
        inputTokens: 1,
        outputTokens: 1,
        durationMs: 1,
      });
    aggregator.applyLine(chapterLine(1), 0);
    aggregator.applyLine(chapterLine(2), 60_000); // ch1 spanned 60s
    aggregator.applyLine(chapterLine(4), 180_000); // gap: ch3 skipped, not counted

    const pace = aggregator.snapshot().pace;
    expect(pace.currentChapter).toBe(4);
    // Only the adjacent 1->2 pair counts; the 2->4 jump is ignored.
    expect(pace.chaptersMeasured).toBe(1);
    expect(pace.msPerChapter).toBe(60_000);
  });

  it("accounts failed-attempt time the usage ledger omits", () => {
    const aggregator = createTelemetryAggregator(pricing);
    const attempt = (failureClass: string, elapsedMs: number) =>
      JSON.stringify({
        stage: "model_attempt",
        chapter: 3,
        operation: "editorial:writer-attributed-units",
        endpoint: "chat",
        model: "gemma4:26b-mlx",
        elapsedMs,
        outcome: "failure",
        failureCode: `OLLAMA_STRUCTURED_${failureClass === "timeout" ? "TIMEOUT" : "NETWORK_FAILURE"}`,
        failureClass,
      });
    aggregator.applyLine(attempt("timeout", 120_000), 1_000);
    aggregator.applyLine(attempt("timeout", 120_000), 2_000);
    aggregator.applyLine(attempt("network", 500), 3_000);

    const failures = aggregator.snapshot().failures;
    expect(failures.count).toBe(3);
    expect(failures.totalMs).toBe(240_500);
    expect(failures.byClass[0]).toEqual({
      failureClass: "timeout",
      count: 2,
      totalMs: 240_000,
    });
  });

  it("estimates cost from per-Mtok pricing and flags unpriced models", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(usageLine, 1_000);
    aggregator.applyLine(
      JSON.stringify({
        stage: "model_usage",
        chapter: 2,
        operation: "images:describe",
        endpoint: "chat",
        model: "gemma4:26b-mlx",
        inputTokens: 1_000_000,
        outputTokens: 0,
        durationMs: 10,
      }),
      2_000,
    );

    const snapshot = aggregator.snapshot();
    const expected = (4_269 / 1e6) * 0.2 + (16_384 / 1e6) * 1.2;
    expect(snapshot.totals.estCostUsd).toBeCloseTo(expected, 8);
    expect(snapshot.totals.unpricedCalls).toBe(1);
  });

  it("counts retries by failure code and attributes the preceding call", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(usageLine, 1_000);
    aggregator.applyLine(retryLine, 2_000);
    aggregator.applyLine(usageLine, 3_000);
    aggregator.applyLine(
      retryLine.replace('"retry":1', '"retry":2'),
      4_000,
    );

    const snapshot = aggregator.snapshot();
    expect(snapshot.totals.retries).toBe(2);
    expect(snapshot.retriesByCode).toEqual([
      {
        failureCode: "OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED",
        count: 2,
      },
    ]);
    expect(snapshot.operations[0]!.retries).toBe(2);
    expect(snapshot.recentRetries[0]!.operation).toBe(
      "extract:entities_aliases",
    );
    expect(snapshot.recentRetries[0]!.retry).toBe(2);
  });

  it("tracks the current phase and resets its timer when the phase changes", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(
      JSON.stringify({
        chapter: 1,
        stage: "extract",
        pass: "inventory",
        window: 1,
        windows: 2,
        state: "running",
      }),
      1_000,
    );
    aggregator.applyLine(
      JSON.stringify({
        chapter: 1,
        stage: "extract",
        pass: "inventory",
        window: 1,
        windows: 2,
        state: "validated",
        rejected: 0,
        cache: false,
      }),
      5_000,
    );

    let phase = aggregator.snapshot().currentPhase;
    expect(phase).toMatchObject({
      chapter: 1,
      stage: "extract",
      pass: "inventory",
      window: 1,
      state: "validated",
      startedAtMs: 1_000,
      updatedAtMs: 5_000,
    });

    aggregator.applyLine(
      JSON.stringify({
        chapter: 1,
        stage: "extract",
        pass: "claims",
        window: 1,
        windows: 2,
        state: "running",
      }),
      6_000,
    );
    phase = aggregator.snapshot().currentPhase;
    expect(phase).toMatchObject({ pass: "claims", startedAtMs: 6_000 });
  });

  it("tracks snapshot item progress and starts a new timer for each item", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(
      JSON.stringify({
        chapter: 4,
        entityId: "entity-1",
        stage: "snapshot",
        item: 1,
        items: 20,
        state: "running",
      }),
      1_000,
    );
    aggregator.applyLine(
      JSON.stringify({
        chapter: 4,
        entityId: "entity-1",
        stage: "snapshot",
        item: 1,
        items: 20,
        state: "published",
      }),
      5_000,
    );

    let phase = aggregator.snapshot().currentPhase;
    expect(phase).toMatchObject({
      chapter: 4,
      stage: "snapshot",
      item: 1,
      items: 20,
      state: "published",
      startedAtMs: 1_000,
    });

    aggregator.applyLine(
      JSON.stringify({
        chapter: 4,
        entityId: "entity-2",
        stage: "snapshot",
        item: 2,
        items: 20,
        state: "running",
      }),
      6_000,
    );
    phase = aggregator.snapshot().currentPhase;
    expect(phase).toMatchObject({
      item: 2,
      items: 20,
      startedAtMs: 6_000,
    });
  });

  it("records agent control interventions", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(
      JSON.stringify({
        stage: "structured_agent_control",
        action: "force_final",
        reason: "turn_ceiling",
        turn: 12,
        maxTurns: 64,
      }),
      1_000,
    );
    const snapshot = aggregator.snapshot();
    expect(snapshot.controlCount).toBe(1);
    expect(snapshot.controls[0]).toMatchObject({
      action: "force_final",
      reason: "turn_ceiling",
      turn: 12,
    });
  });

  it("tracks in-flight calls from start and stream lines until usage lands", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(
      JSON.stringify({
        stage: "model_call_start",
        chapter: 1,
        operation: "extract:entities_aliases",
        endpoint: "chat",
        model: "openai/gpt-5.6-luna",
        at: "2026-07-30T20:00:00.000Z",
      }),
      1_000,
    );
    aggregator.applyLine(
      JSON.stringify({
        stage: "model_stream",
        operation: "extract:entities_aliases",
        model: "openai/gpt-5.6-luna",
        outputChars: 2_048,
        elapsedMs: 4_000,
        at: "2026-07-30T20:00:04.000Z",
      }),
      5_000,
    );

    let snapshot = aggregator.snapshot();
    expect(snapshot.inFlight).toMatchObject({
      operation: "extract:entities_aliases",
      outputChars: 2_048,
      startedAtMs: Date.parse("2026-07-30T20:00:00.000Z"),
    });

    aggregator.applyLine(usageLine, 9_000);
    snapshot = aggregator.snapshot();
    expect(snapshot.inFlight).toBeNull();
  });

  it("prefers the line's own `at` timestamp over arrival time", () => {
    const aggregator = createTelemetryAggregator(pricing);
    const explicit = "2026-07-30T20:00:00.000Z";
    aggregator.applyLine(
      JSON.stringify({
        stage: "model_usage",
        chapter: null,
        operation: "search:embed",
        endpoint: "embed",
        model: "qwen3-embedding:8b",
        inputTokens: 128,
        outputTokens: 0,
        durationMs: 40,
        at: explicit,
      }),
      99_999,
    );
    const snapshot = aggregator.snapshot();
    expect(snapshot.lastUsageAtMs).toBe(Date.parse(explicit));
  });

  it("marks backlog lines as unstamped and surfaces raw failure codes", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(usageLine, 1_000, false);
    aggregator.applyLine("INGEST_UNEXPECTED_FAILURE", 2_000);
    aggregator.applyLine("$ node --import tsx src/cli.ts ingest", 3_000);

    const snapshot = aggregator.snapshot();
    const [banner, failure, usage] = snapshot.feed;
    expect(usage!.stamped).toBe(false);
    expect(failure!.tone).toBe("fail");
    expect(banner!.tone).toBe("dim");
  });

  it("reset clears every aggregate for a fresh run", () => {
    const aggregator = createTelemetryAggregator(pricing);
    aggregator.applyLine(usageLine, 1_000);
    aggregator.applyLine(retryLine, 2_000);
    aggregator.reset();
    const snapshot = aggregator.snapshot();
    expect(snapshot.totals).toMatchObject({ calls: 0, retries: 0 });
    expect(snapshot.operations).toHaveLength(0);
    expect(snapshot.feed).toHaveLength(0);
    expect(snapshot.currentPhase).toBeNull();
  });
});

describe("public maintenance telemetry", () => {
  it("retains usage and control counters but never private model/tool payloads", () => {
    expect(publicTelemetryLine(usageLine)).toBe(usageLine);
    const safe = publicTelemetryLine(JSON.stringify({ stage: "component_review_attempt_failed", chapter: 1,
      failureCode: "INVALID_PROTOCOL", reason: "a source quotation", messages: [{ content: "private source" }],
      toolArguments: { secret: "secret" }, rawResponse: "private prose", stack: "private stack", inputTokens: 10 }));
    expect(JSON.parse(safe!)).toEqual({ stage: "component_review_attempt_failed", chapter: 1, failureCode: "INVALID_PROTOCOL", inputTokens: 10 });
    expect(publicTelemetryLine(JSON.stringify({ stage: "structured_agent_control", action: "continue", reason: "required_tools_missing", turn: 2 })))
      .toContain("required_tools_missing");
  });
  it("omits unstructured prose, malformed JSON and oversized text, preserving bare diagnostics", () => {
    expect(publicTelemetryLine("Error: private source text")).toBeNull();
    expect(publicTelemetryLine('{"messages": [')).toBeNull();
    expect(publicTelemetryLine(JSON.stringify({ secret: "value" }))).toBeNull();
    expect(publicTelemetryLine("INGEST_UNEXPECTED_FAILURE")).toBe("INGEST_UNEXPECTED_FAILURE");
    expect(publicTelemetryLine(JSON.stringify({ stage: "extract", raw: "private", operation: "x".repeat(161) })))
      .toBe('{"stage":"extract"}');
  });
});

describe("formatters", () => {
  it("formats cost, tokens, and duration for compact display", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(0.0042)).toBe("$0.0042");
    expect(formatUsd(0.042)).toBe("$0.042");
    expect(formatUsd(4.2)).toBe("$4.20");
    expect(formatTokens(512)).toBe("512");
    expect(formatTokens(4_269)).toBe("4.3k");
    expect(formatTokens(16_384)).toBe("16k");
    expect(formatTokens(2_500_000)).toBe("2.50M");
    expect(formatDuration(950)).toBe("950ms");
    expect(formatDuration(9_400)).toBe("9.4s");
    expect(formatDuration(133_045)).toBe("2m 13s");
    expect(formatDuration(3_700_000)).toBe("1h 01m");
  });

  it("returns null cost for unpriced models", () => {
    expect(estimateCostUsd({}, "mystery", 1_000, 1_000)).toBeNull();
    expect(
      estimateCostUsd(pricing, "openai/gpt-5.6-luna", 1_000_000, 0),
    ).toBeCloseTo(0.2, 8);
  });
});
