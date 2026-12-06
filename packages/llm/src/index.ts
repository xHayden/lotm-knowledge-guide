import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import type { Agent as UndiciAgent } from "undici";
// @ts-expect-error The exact-pinned Undici private subpath has no declaration.
import AgentImplementation from "undici/lib/dispatcher/agent.js";
import { auditOperation, auditRecord, auditedFetch, finishResponseAudit } from "./audit";
import { linkModelResponse, memoizedModelFetch, modelCallMemoFrame, modelResponseFromMemo, rejectModelResponse } from "./memo";
export { auditScope, auditOperation, auditRecord, auditConfiguration } from "./audit";

// The package root initializes a process-global dispatcher on import. Load
// only its pinned Agent implementation so Gateway fetches stay untouched.
const OllamaAgent = AgentImplementation as typeof UndiciAgent;
const ollamaDispatcher = new OllamaAgent({ headersTimeout: 0, bodyTimeout: 0 });

export type ChatModelProvider =
  | "ollama"
  | "vercel-ai-gateway";

export type AIGatewayReasoningEffort =
  | "none"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export interface ChatRuntimeConfig {
  LLM_CHAT_PROVIDER?: ChatModelProvider;
  AI_GATEWAY_API_KEY?: string;
  AI_GATEWAY_MODEL?: string;
  AI_GATEWAY_REASONING_EFFORT?: AIGatewayReasoningEffort;
  /**
   * "1" streams Gateway chat responses so observers can watch generation
   * progress. The assembled response is byte-identical in meaning to the
   * non-streaming payload; this changes observability, never outcomes.
   */
  AI_GATEWAY_STREAM?: string;
}

export interface OllamaRuntimeConfig extends ChatRuntimeConfig {
  OLLAMA_BASE_URL: string;
  OLLAMA_EXTRACTION_MODEL: string;
  OLLAMA_VISION_MODEL: string;
  OLLAMA_EMBEDDING_MODEL: string;
  OLLAMA_EMBEDDING_DIMENSIONS: number;
}

export interface ChatModelIdentity {
  provider: ChatModelProvider;
  model: string;
  reasoningPolicy: AIGatewayReasoningEffort | "per-call";
  /**
   * Cache identity stays backward-compatible for local Ollama artifacts while
   * keeping Gateway artifacts isolated from local results.
   */
  cacheTag: string;
}

export const defaultAIGatewayBaseUrl =
  "https://ai-gateway.vercel.sh/v1";
export const defaultAIGatewayModel = "openai/gpt-5.6-luna";

export function chatModelIdentity(
  config: Pick<OllamaRuntimeConfig, "OLLAMA_EXTRACTION_MODEL"> &
    ChatRuntimeConfig,
): ChatModelIdentity {
  const provider = config.LLM_CHAT_PROVIDER ?? "ollama";
  const model =
    provider === "vercel-ai-gateway"
      ? config.AI_GATEWAY_MODEL ?? defaultAIGatewayModel
      : config.OLLAMA_EXTRACTION_MODEL;
  const reasoningPolicy =
    provider === "vercel-ai-gateway"
      ? config.AI_GATEWAY_REASONING_EFFORT ?? "per-call"
      : "per-call";
  return {
    provider,
    model,
    reasoningPolicy,
    cacheTag:
      provider === "ollama"
        ? model
        : `${provider}:${model}:reasoning-${reasoningPolicy}`,
  };
}

export type OllamaEmbeddingConfig = Pick<
  OllamaRuntimeConfig,
  | "OLLAMA_BASE_URL"
  | "OLLAMA_EMBEDDING_MODEL"
  | "OLLAMA_EMBEDDING_DIMENSIONS"
>;

interface ToolCall {
  id?: string;
  type?: "function";
  function: {
    index?: number;
    name: string;
    arguments: unknown;
  };
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string;
  images?: string[];
  tool_name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

interface ChatResponse {
  message?: ChatMessage;
  done_reason?: string;
}

export type StructuredAgentTraceEvent =
  | {
      phase: "assistant";
      turn: number;
      toolsEnabled: boolean;
      doneReason: string | null;
      content: string | null;
      toolCalls: ToolCall[];
    }
  | {
      phase: "tool_result";
      turn: number;
      toolName: string;
      arguments: unknown;
      result: unknown;
    }
  | {
      phase: "tool_error";
      turn: number;
      toolName: string;
      arguments: unknown;
      error: string;
    }
  | {
      phase: "final_parse_error";
      turn: number;
      error: string;
    }
  | {
      phase: "control";
      turn: number;
      action: "force_final" | "continue_required_work";
      reason:
        | "turn_ceiling"
        | "repeated_fixed_boundary_call"
        | "model_ended_lookup"
        | "application_incomplete"
        | "unconstrained_output_budget";
      feedback?: string;
      progressKey?: string;
    };

export const modelOperationMaxRetries = 3;

/**
 * A request that already burned the full deadline is expensive to replay and
 * likely to time out again (runaway generation especially), so a timeout gets
 * one bounded retry rather than three blind full-deadline replays. A genuine
 * connection drop stays at the full retry budget.
 */
export const modelTimeoutMaxRetries = 1;
export const structuredAgentContextWindow = 131_072;
export const structuredOutputProtocolVersion =
  "prompt-grounded-json-schema-v1";

export interface ModelUsageEvent {
  /** Caller-supplied stage label. Unlabeled calls report `unattributed`. */
  operation: string;
  endpoint: "chat" | "embed" | "evaluate";
  model: string;
  /** Prompt tokens the model actually ingested for this single request. */
  inputTokens: number;
  /** Tokens the model actually generated for this single request. */
  outputTokens: number;
  durationMs: number;
  /** Served by the model-call memo: no model work, so no tokens. */
  memoHit?: true;
}

export type ModelUsageObserver = (event: ModelUsageEvent) => void;

const unattributedModelOperation = "unattributed";

let modelUsageObserver: ModelUsageObserver | null = null;

/**
 * Token accounting observes the transport. Every request reports the counts
 * the model returned, including requests that later fail validation, because
 * a rejected response still cost prompt ingestion and generation. Observation
 * never changes control flow, cache keys, retries, or corpus state.
 */
export function setModelUsageObserver(
  observer: ModelUsageObserver | null,
) {
  modelUsageObserver = observer;
}

function tokenCount(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : 0;
}

export function reportModelUsage(event: ModelUsageEvent) {
  auditRecord("model_usage", event);
  const observer = modelUsageObserver;
  if (!observer) return;
  try {
    observer(event);
  } catch {
    // Telemetry is not an authority. A broken observer must not fail or
    // retry a model operation that already succeeded.
  }
}

export type ModelFailureClass =
  | "timeout"
  | "network"
  | "budget"
  | "empty"
  | "schema"
  | "other";

export type ModelActivityEvent =
  | {
      type: "call_start";
      operation: string;
      endpoint: "chat" | "embed";
      model: string;
    }
  | {
      type: "stream_progress";
      operation: string;
      model: string;
      /** Characters generated so far, content and tool arguments combined. */
      outputChars: number;
      elapsedMs: number;
    }
  | {
      // Terminal record for a FAILED transport attempt. Success is already
      // covered by the model_usage record's durationMs; this closes the gap
      // where a failed attempt left no elapsed time or failure class, so
      // timeout/retry cost was invisible to measurement.
      type: "attempt_end";
      operation: string;
      endpoint: "chat" | "embed";
      model: string;
      elapsedMs: number;
      outcome: "failure";
      failureCode: string;
      failureClass: ModelFailureClass;
    };

export type ModelActivityObserver = (event: ModelActivityEvent) => void;

let modelActivityObserver: ModelActivityObserver | null = null;

/**
 * Activity observation marks the start of each transport request and, when
 * Gateway streaming is enabled, generation progress. Like usage accounting it
 * never changes control flow, retries, or corpus state.
 */
export function setModelActivityObserver(
  observer: ModelActivityObserver | null,
) {
  modelActivityObserver = observer;
}

function reportModelActivity(event: ModelActivityEvent) {
  const observer = modelActivityObserver;
  if (!observer) return;
  try {
    observer(event);
  } catch {
    // Same stance as usage accounting: a broken observer must not fail the
    // model operation it is watching.
  }
}

/**
 * A fetch rejection from an AbortSignal.timeout deadline surfaces as a
 * TimeoutError/AbortError; everything else (DNS, refused, reset) is a genuine
 * connection failure. Distinguishing them lets a timeout be measured — and
 * later failed-over — separately from a network drop.
 */
function abortSuffix(cause: unknown): "_TIMEOUT" | "_NETWORK_FAILURE" {
  const name =
    cause && typeof cause === "object" && "name" in cause
      ? String((cause as { name?: unknown }).name)
      : "";
  return name === "TimeoutError" || name === "AbortError"
    ? "_TIMEOUT"
    : "_NETWORK_FAILURE";
}

function ollamaAbortSuffix(cause: unknown): "_TIMEOUT" | "_NETWORK_FAILURE" {
  const nested = cause && typeof cause === "object" && "cause" in cause ? cause.cause : null;
  return nested && typeof nested === "object" && "code" in nested &&
    nested.code === "UND_ERR_HEADERS_TIMEOUT" ? "_TIMEOUT" : abortSuffix(cause);
}

/** Bucket a failure code so failed-attempt time can be attributed by cause. */
export function classifyModelFailure(code: string): ModelFailureClass {
  if (/_TIMEOUT$/u.test(code)) return "timeout";
  if (/_NETWORK_FAILURE$|_REQUEST_FAILED$/u.test(code)) return "network";
  if (/_BUDGET_EXHAUSTED$/u.test(code)) return "budget";
  if (/_RESPONSE_EMPTY$|_FINAL_RESPONSE_EMPTY$/u.test(code)) return "empty";
  if (
    /SCHEMA_INVALID|JSON_INVALID|_RESPONSE_INVALID$|REPAIR_EXHAUSTED|TOOL_|_WORK_STALLED$/u.test(
      code,
    )
  ) {
    return "schema";
  }
  return "other";
}

/**
 * Emit the terminal record for a failed attempt: elapsed time + classified
 * cause, so timeout/retry cost is measurable. Never throws (telemetry is not an
 * authority); the caller rethrows the original error.
 */
function reportAttemptFailure(
  operation: string | undefined,
  endpoint: "chat" | "embed",
  model: string,
  startedAt: number,
  error: unknown,
) {
  const failureCode = error instanceof Error ? error.message : "UNKNOWN";
  reportModelActivity({
    type: "attempt_end",
    operation: operation ?? unattributedModelOperation,
    endpoint,
    model,
    elapsedMs: Date.now() - startedAt,
    outcome: "failure",
    failureCode,
    failureClass: classifyModelFailure(failureCode),
  });
}

function withResponseSchemaContract(
  messages: readonly ChatMessage[],
  responseSchema: unknown,
) {
  const contract = [
    "FINAL RESPONSE CONTRACT:",
    "When no more tools are needed, return only one JSON object that exactly matches this JSON Schema. Do not rename keys, omit required fields, add prose, or use Markdown fences.",
    JSON.stringify(responseSchema),
  ].join("\n");
  const systemIndex = messages.findIndex(
    (message) => message.role === "system",
  );
  if (systemIndex < 0) {
    return [
      { role: "system" as const, content: contract },
      ...messages,
    ];
  }
  return messages.map((message, index) =>
    index === systemIndex
      ? {
          ...message,
          content: [message.content, contract]
            .filter(Boolean)
            .join("\n\n"),
        }
      : message,
  );
}

/**
 * HTTP statuses that a replay cannot fix: missing/invalid credentials and an
 * exhausted or unpaid provider account (402). Retrying them only burns the
 * budget instantly, as two September 24 Gateway runs did.
 */
const nonRetryableHttpStatuses = new Set([401, 402, 403]);

function httpStatusOf(error: Error): number | null {
  const cause = error.cause;
  return cause && typeof cause === "object" && "status" in cause &&
    typeof cause.status === "number" ? cause.status : null;
}

/**
 * Wait before re-sending after a transport failure. A timeout or connection
 * drop often means the host or network is briefly unavailable (for example the
 * first seconds after the machine wakes from sleep, before DNS returns), so
 * immediate retries would all fail within a second. The retry count is
 * unchanged; only the spacing differs. A request the server answered with
 * another 4xx status keeps its immediate retries, since waiting cannot change
 * that answer. `MODEL_TRANSPORT_RETRY_BACKOFF_MS` is a comma-separated list
 * indexed by retry (the last value repeats); `0` disables waiting. Tests run
 * without waiting unless they set the variable.
 */
export function transportRetryBackoffMs(retryIndex: number) {
  const raw = process.env.MODEL_TRANSPORT_RETRY_BACKOFF_MS ??
    (process.env.VITEST ? "0" : "15000,60000,240000");
  const steps = raw.split(",").map((value) => Number(value.trim()))
    .filter((value) => Number.isFinite(value) && value >= 0);
  if (steps.length === 0) return 0;
  return steps[Math.min(retryIndex, steps.length - 1)]!;
}

/** No status (connection drop, timeout), request timeout, rate limit or server error. */
function mayRecoverByWaiting(error: unknown) {
  const status = error instanceof Error ? httpStatusOf(error) : null;
  return status === null || status === 408 || status === 429 || status >= 500;
}

/**
 * A model transport failure (timeout, dropped connection, or a status that
 * waiting can change) anywhere in the cause chain. The deepest classified
 * model error decides, so a wrapper code cannot hide an HTTP 4xx answer.
 */
export function isModelTransportFailure(error: unknown) {
  let transport = false;
  for (let current = error, depth = 0; current instanceof Error && depth < 8; current = current.cause, depth += 1) {
    const failureClass = classifyModelFailure(current.message);
    if (failureClass === "timeout") transport = true;
    else if (failureClass === "network") transport = mayRecoverByWaiting(current);
    else if (failureClass !== "other") transport = false;
  }
  return transport;
}

export function isRetryableModelFailure(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (/_REQUEST_FAILED$/u.test(error.message)) {
    const status = httpStatusOf(error);
    if (status !== null && nonRetryableHttpStatuses.has(status)) return false;
  }
  return (
    /_NETWORK_FAILURE$/u.test(error.message) ||
    /_TIMEOUT$/u.test(error.message) ||
    /_REQUEST_FAILED$/u.test(error.message) ||
    /_(?:OUTPUT|TURN)_BUDGET_EXHAUSTED$/u.test(error.message) ||
    /_RESPONSE_EMPTY$/u.test(error.message) ||
    /_RESPONSE_INVALID$/u.test(error.message) ||
    /_FINAL_RESPONSE_EMPTY$/u.test(error.message) ||
    error.message === "OLLAMA_AGENT_REQUIRED_WORK_STALLED" ||
    error.message === "OLLAMA_STRUCTURED_JSON_INVALID" ||
    error.message.startsWith("OLLAMA_STRUCTURED_SCHEMA_INVALID:") ||
    error.message === "OLLAMA_STRUCTURED_REPAIR_EXHAUSTED" ||
    error.message === "OLLAMA_TOOL_ARGUMENTS_JSON_INVALID" ||
    error.message === "OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID" ||
    error.message === "OLLAMA_TOOL_NAME_INVALID" ||
    error.message === "OLLAMA_EMBEDDING_COUNT_MISMATCH" ||
    error.message === "OLLAMA_EMBEDDING_DIMENSION_MISMATCH" ||
    error.message === "OLLAMA_EMBEDDING_VALUE_INVALID"
  );
}

export async function retryTransientModelOperation<Output>(
  operation: (retryIndex: number) => Promise<Output>,
  options: {
    operation: string;
    maxRetries?: number;
    /** Authoritative owners can require the full whole-operation timeout budget. */
    timeoutMaxRetries?: number;
    // Narrow which failures are worth retrying for this specific operation.
    // Defaults to the global transient-failure classifier. A caller that has a
    // cheaper fallback than a re-roll (e.g. identity review can accept the
    // resolver draft) can exclude non-convergence codes so they fall through
    // immediately instead of re-burning the budget.
    isRetryable?: (error: unknown) => boolean;
  },
) {
  const maxRetries = options.maxRetries ?? modelOperationMaxRetries;
  const isRetryable = options.isRetryable ?? isRetryableModelFailure;
  for (let retryIndex = 0; ; retryIndex += 1) {
    try {
      return await auditOperation(options.operation, { retryIndex }, () =>
        modelCallMemoFrame(() => operation(retryIndex)));
    } catch (error) {
      const failureCode = error instanceof Error ? error.message : "UNKNOWN";
      const failureClass = classifyModelFailure(failureCode);
      // A timeout fails over faster than a genuine transient error.
      const cap =
        failureClass === "timeout"
          ? Math.min(maxRetries, options.timeoutMaxRetries ?? modelTimeoutMaxRetries)
          : maxRetries;
      if (retryIndex >= cap || !isRetryable(error)) {
        throw error;
      }
      const backoffMs =
        (failureClass === "timeout" || failureClass === "network") &&
        mayRecoverByWaiting(error)
          ? transportRetryBackoffMs(retryIndex)
          : 0;
      process.stdout.write(
        `${JSON.stringify({
          stage: "model_retry",
          operation: options.operation,
          failureCode,
          failureClass,
          retry: retryIndex + 1,
          maxRetries: cap,
          backoffMs,
          at: new Date().toISOString(),
        })}\n`,
      );
      if (backoffMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }
}

async function postOllamaJson<T>(
  config: Pick<OllamaRuntimeConfig, "OLLAMA_BASE_URL">,
  path: "/api/chat" | "/api/embed",
  body: unknown,
  errorNamespace: string,
  timeoutMs: number,
): Promise<T> {
  const requestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    dispatcher: ollamaDispatcher,
  };
  const response = await memoizedModelFetch(`${config.OLLAMA_BASE_URL}${path}`, requestInit, {
    provider: "ollama",
    baseUrl: config.OLLAMA_BASE_URL,
    model: String((body as { model?: unknown }).model),
  }).catch((cause) => {
    throw new Error(`${errorNamespace}${ollamaAbortSuffix(cause)}`, { cause });
  });
  if (!response.ok) {
    throw new Error(`${errorNamespace}_REQUEST_FAILED`, {
      cause: { status: response.status, statusText: response.statusText },
    });
  }
  let payload: T;
  try {
    payload = (await response.json()) as T;
  } catch (cause) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`, { cause });
  }
  if (payload && typeof payload === "object") linkModelResponse(payload, response);
  return payload;
}

interface ChatRequestInput {
  model: string;
  messages: ChatMessage[];
  format?: unknown;
  tools?: readonly unknown[];
  think: false | "low" | "medium" | "high";
  numPredict: number;
  numContext?: number;
  seed?: number;
  timeoutMs?: number;
  errorNamespace: string;
  operation?: string;
  transport?: "configured" | "ollama";
}

function parseOllamaChatResponse(
  payload: unknown,
  errorNamespace: string,
): ChatResponse {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const record = payload as Record<string, unknown>;
  const doneReason = record.done_reason;
  if (
    doneReason !== undefined &&
    doneReason !== null &&
    typeof doneReason !== "string"
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const rawMessage = record.message;
  if (rawMessage === undefined || rawMessage === null) {
    return {
      ...(typeof doneReason === "string"
        ? { done_reason: doneReason }
        : {}),
    } satisfies ChatResponse;
  }
  if (
    typeof rawMessage !== "object" ||
    Array.isArray(rawMessage)
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const messageRecord = rawMessage as Record<string, unknown>;
  const content = messageRecord.content;
  if (
    content !== undefined &&
    content !== null &&
    typeof content !== "string"
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const rawToolCalls = messageRecord.tool_calls;
  if (
    rawToolCalls !== undefined &&
    rawToolCalls !== null &&
    !Array.isArray(rawToolCalls)
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const toolCalls = (rawToolCalls ?? []).map((rawToolCall) => {
    if (
      !rawToolCall ||
      typeof rawToolCall !== "object" ||
      Array.isArray(rawToolCall)
    ) {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
    }
    const toolCallRecord = rawToolCall as Record<string, unknown>;
    const rawFunction = toolCallRecord.function;
    if (
      !rawFunction ||
      typeof rawFunction !== "object" ||
      Array.isArray(rawFunction)
    ) {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
    }
    const functionRecord = rawFunction as Record<string, unknown>;
    if (typeof functionRecord.name !== "string") {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
    }
    return {
      type: "function" as const,
      function: {
        ...(typeof functionRecord.index === "number"
          ? { index: functionRecord.index }
          : {}),
        name: functionRecord.name,
        arguments: functionRecord.arguments,
      },
    };
  });
  return {
    message: {
      role: "assistant",
      ...(typeof content === "string" ? { content } : {}),
      ...(Array.isArray(rawToolCalls)
        ? { tool_calls: toolCalls }
        : {}),
    },
    ...(typeof doneReason === "string"
      ? { done_reason: doneReason }
      : {}),
  } satisfies ChatResponse;
}

async function ollamaChatRequest(
  config: OllamaRuntimeConfig,
  input: ChatRequestInput,
): Promise<ChatResponse> {
  const startedAt = Date.now();
  reportModelActivity({
    type: "call_start",
    operation: input.operation ?? unattributedModelOperation,
    endpoint: "chat",
    model: input.model,
  });
  const payload = await postOllamaJson<unknown>(
    config,
    "/api/chat",
    {
      model: input.model,
      messages: input.messages,
      ...(input.tools ? { tools: input.tools } : {}),
      ...(input.format ? { format: input.format } : {}),
      stream: false,
      think: input.think,
      options: {
        temperature: 0,
        seed: input.seed ?? 42,
        num_predict: input.numPredict,
        ...(input.numContext
          ? { num_ctx: input.numContext }
          : {}),
      },
    },
    input.errorNamespace,
    input.timeoutMs ?? 15 * 60_000,
  );
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`${input.errorNamespace}_RESPONSE_INVALID`);
  }
  const record = payload as Record<string, unknown>;
  const memoHit = modelResponseFromMemo(record);
  reportModelUsage({
    operation: input.operation ?? unattributedModelOperation,
    endpoint: "chat",
    model: input.model,
    inputTokens: memoHit ? 0 : tokenCount(record.prompt_eval_count),
    outputTokens: memoHit ? 0 : tokenCount(record.eval_count),
    durationMs: Date.now() - startedAt,
    ...(memoHit ? { memoHit: true as const } : {}),
  });
  const parsed = parseOllamaChatResponse(payload, input.errorNamespace);
  linkModelResponse(parsed, record);
  return parsed;
}

function gatewayErrorNamespace(errorNamespace: string) {
  return errorNamespace.replace(/^OLLAMA_/u, "AI_GATEWAY_");
}

function gatewayMessages(messages: readonly ChatMessage[]) {
  return messages.map((message) => {
    if (message.role === "tool") {
      if (!message.tool_call_id) {
        throw new Error("AI_GATEWAY_TOOL_CALL_ID_REQUIRED");
      }
      return {
        role: "tool" as const,
        content: message.content ?? "",
        tool_call_id: message.tool_call_id,
      };
    }
    if (message.images?.length) {
      throw new Error("AI_GATEWAY_TEXT_IMAGE_UNSUPPORTED");
    }
    if (message.role !== "assistant") {
      return {
        role: message.role,
        content: message.content ?? "",
      };
    }
    const toolCalls = message.tool_calls?.map((call) => {
      if (!call.id) {
        throw new Error("AI_GATEWAY_TOOL_CALL_ID_REQUIRED");
      }
      return {
        id: call.id,
        type: "function" as const,
        function: {
          name: call.function.name,
          arguments:
            typeof call.function.arguments === "string"
              ? call.function.arguments
              : JSON.stringify(call.function.arguments),
        },
      };
    });
    return {
      role: "assistant" as const,
      content: message.content ?? null,
      ...(toolCalls ? { tool_calls: toolCalls } : {}),
    };
  });
}

function parseGatewayChatResponse(
  payload: unknown,
  errorNamespace: string,
): ChatResponse {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.choices) || record.choices.length === 0) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const rawChoice = record.choices[0];
  if (
    !rawChoice ||
    typeof rawChoice !== "object" ||
    Array.isArray(rawChoice)
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const choice = rawChoice as Record<string, unknown>;
  const finishReason = choice.finish_reason;
  if (
    finishReason !== undefined &&
    finishReason !== null &&
    typeof finishReason !== "string"
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const rawMessage = choice.message;
  if (
    !rawMessage ||
    typeof rawMessage !== "object" ||
    Array.isArray(rawMessage)
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const messageRecord = rawMessage as Record<string, unknown>;
  const content = messageRecord.content;
  if (
    content !== undefined &&
    content !== null &&
    typeof content !== "string"
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const rawToolCalls = messageRecord.tool_calls;
  if (
    rawToolCalls !== undefined &&
    rawToolCalls !== null &&
    !Array.isArray(rawToolCalls)
  ) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const toolCalls = (rawToolCalls ?? []).map((rawToolCall) => {
    if (
      !rawToolCall ||
      typeof rawToolCall !== "object" ||
      Array.isArray(rawToolCall)
    ) {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
    }
    const toolCallRecord = rawToolCall as Record<string, unknown>;
    const id = toolCallRecord.id;
    const rawFunction = toolCallRecord.function;
    if (
      typeof id !== "string" ||
      id.length === 0 ||
      !rawFunction ||
      typeof rawFunction !== "object" ||
      Array.isArray(rawFunction)
    ) {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
    }
    const functionRecord = rawFunction as Record<string, unknown>;
    if (
      typeof functionRecord.name !== "string" ||
      typeof functionRecord.arguments !== "string"
    ) {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
    }
    return {
      id,
      type: "function" as const,
      function: {
        name: functionRecord.name,
        arguments: functionRecord.arguments,
      },
    };
  });
  return {
    message: {
      role: "assistant",
      ...(typeof content === "string" ? { content } : {}),
      ...(Array.isArray(rawToolCalls)
        ? { tool_calls: toolCalls }
        : {}),
    },
    ...(typeof finishReason === "string"
      ? { done_reason: finishReason }
      : {}),
  } satisfies ChatResponse;
}

/**
 * Reassembles an OpenAI-compatible chat-completions SSE stream into the same
 * payload shape the non-streaming endpoint returns, so one validation path
 * serves both transports. Exported for tests.
 */
export function createGatewayStreamAssembler(options: {
  errorNamespace: string;
  onProgress?: (outputChars: number) => void;
}) {
  let buffer = "";
  let content = "";
  let sawContent = false;
  let finishReason: string | null = null;
  let usage: unknown = null;
  let done = false;
  const toolCalls = new Map<
    number,
    { id: string | null; name: string; argumentsText: string }
  >();

  const outputChars = () => {
    let total = content.length;
    for (const call of toolCalls.values()) {
      total += call.argumentsText.length;
    }
    return total;
  };

  const applyData = (data: string) => {
    if (data === "[DONE]") {
      done = true;
      return;
    }
    let chunk: unknown;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new Error(`${options.errorNamespace}_RESPONSE_INVALID`);
    }
    if (!chunk || typeof chunk !== "object" || Array.isArray(chunk)) {
      throw new Error(`${options.errorNamespace}_RESPONSE_INVALID`);
    }
    const record = chunk as Record<string, unknown>;
    if (record.usage && typeof record.usage === "object") {
      usage = record.usage;
    }
    const choice = Array.isArray(record.choices)
      ? (record.choices[0] as Record<string, unknown> | undefined)
      : undefined;
    if (!choice || typeof choice !== "object") return;
    if (typeof choice.finish_reason === "string") {
      finishReason = choice.finish_reason;
    }
    const delta = choice.delta as Record<string, unknown> | undefined;
    if (!delta || typeof delta !== "object") return;
    if (typeof delta.content === "string") {
      content += delta.content;
      sawContent = true;
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const rawDelta of delta.tool_calls) {
        if (!rawDelta || typeof rawDelta !== "object") continue;
        const callDelta = rawDelta as Record<string, unknown>;
        const index =
          typeof callDelta.index === "number" ? callDelta.index : 0;
        let call = toolCalls.get(index);
        if (!call) {
          call = { id: null, name: "", argumentsText: "" };
          toolCalls.set(index, call);
        }
        if (typeof callDelta.id === "string" && callDelta.id) {
          call.id = callDelta.id;
        }
        const functionDelta = callDelta.function as
          | Record<string, unknown>
          | undefined;
        if (functionDelta && typeof functionDelta === "object") {
          if (typeof functionDelta.name === "string") {
            call.name += functionDelta.name;
          }
          if (typeof functionDelta.arguments === "string") {
            call.argumentsText += functionDelta.arguments;
          }
        }
      }
    }
    options.onProgress?.(outputChars());
  };

  return {
    push(text: string) {
      buffer += text;
      let boundary = buffer.indexOf("\n");
      while (boundary >= 0) {
        const line = buffer.slice(0, boundary).trim();
        buffer = buffer.slice(boundary + 1);
        if (line.startsWith("data:")) {
          applyData(line.slice(5).trim());
        }
        boundary = buffer.indexOf("\n");
      }
    },
    /** Whether the provider signalled the end of the stream. */
    done: () => done,
    finish(): Record<string, unknown> {
      const trailing = buffer.trim();
      if (trailing.startsWith("data:")) {
        applyData(trailing.slice(5).trim());
      }
      return {
        choices: [
          {
            message: {
              role: "assistant",
              ...(sawContent ? { content } : {}),
              ...(toolCalls.size > 0
                ? {
                    tool_calls: [...toolCalls.entries()]
                      .sort(([left], [right]) => left - right)
                      .map(([, call]) => ({
                        id: call.id,
                        type: "function",
                        function: {
                          name: call.name,
                          arguments: call.argumentsText,
                        },
                      })),
                  }
                : {}),
            },
            ...(finishReason === null
              ? {}
              : { finish_reason: finishReason }),
          },
        ],
        ...(usage === null ? {} : { usage }),
      };
    },
  };
}

async function gatewayChatRequest(
  config: OllamaRuntimeConfig,
  input: ChatRequestInput,
): Promise<ChatResponse> {
  const errorNamespace = gatewayErrorNamespace(input.errorNamespace);
  const apiKey = config.AI_GATEWAY_API_KEY?.trim();
  if (!apiKey) throw new Error("AI_GATEWAY_API_KEY_REQUIRED");
  const streaming = config.AI_GATEWAY_STREAM === "1";
  const startedAt = Date.now();
  reportModelActivity({
    type: "call_start",
    operation: input.operation ?? unattributedModelOperation,
    endpoint: "chat",
    model: input.model,
  });
  const response = await memoizedModelFetch(
    `${defaultAIGatewayBaseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: input.model,
        messages: gatewayMessages(input.messages),
        ...(input.tools
          ? { tools: input.tools, tool_choice: "auto" }
          : {}),
        ...(input.format
          ? {
              response_format: {
                type: "json_schema",
                json_schema: {
                  name: "lotm_structured_response",
                  schema: input.format,
                },
              },
            }
          : {}),
        stream: streaming,
        ...(streaming
          ? { stream_options: { include_usage: true } }
          : {}),
        temperature: 0,
        max_tokens: input.numPredict,
        providerOptions: {
          gateway: {
            disallowPromptTraining: true,
          },
        },
        reasoning: {
          effort:
            config.AI_GATEWAY_REASONING_EFFORT ??
            (input.think === false ? "none" : input.think),
        },
      }),
      signal: AbortSignal.timeout(
        input.timeoutMs ?? 15 * 60_000,
      ),
    },
    { provider: "vercel-ai-gateway" },
  ).catch((cause) => {
    throw new Error(`${errorNamespace}${abortSuffix(cause)}`, { cause });
  });
  if (!response.ok) {
    throw new Error(`${errorNamespace}_REQUEST_FAILED`, {
      cause: { status: response.status, statusText: response.statusText },
    });
  }
  let payload: unknown;
  if (streaming) {
    if (!response.body) {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
    }
    let lastProgressAt = startedAt;
    const assembler = createGatewayStreamAssembler({
      errorNamespace,
      onProgress: (outputChars) => {
        const now = Date.now();
        if (now - lastProgressAt < 1_000) return;
        lastProgressAt = now;
        reportModelActivity({
          type: "stream_progress",
          operation: input.operation ?? unattributedModelOperation,
          model: input.model,
          outputChars,
          elapsedMs: now - startedAt,
        });
      },
    });
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        assembler.push(decoder.decode(value, { stream: true }));
      }
      assembler.push(decoder.decode());
    } catch (error) {
      void reader.cancel().catch(() => undefined);
      await finishResponseAudit(response, true);
      if (
        error instanceof Error &&
        error.message.endsWith("_RESPONSE_INVALID")
      ) {
        throw error;
      }
      throw new Error(`${errorNamespace}${abortSuffix(error)}`, { cause: error });
    } finally {
      await finishResponseAudit(response);
    }
    payload = assembler.finish();
  } else {
    try {
      payload = await response.json();
    } catch (cause) {
      throw new Error(`${errorNamespace}_RESPONSE_INVALID`, { cause });
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`${errorNamespace}_RESPONSE_INVALID`);
  }
  const record = payload as Record<string, unknown>;
  linkModelResponse(record, response);
  const memoHit = modelResponseFromMemo(record);
  const usage =
    record.usage &&
    typeof record.usage === "object" &&
    !Array.isArray(record.usage)
      ? (record.usage as Record<string, unknown>)
      : null;
  reportModelUsage({
    operation: input.operation ?? unattributedModelOperation,
    endpoint: "chat",
    model: input.model,
    inputTokens: memoHit ? 0 : tokenCount(usage?.prompt_tokens),
    outputTokens: memoHit ? 0 : tokenCount(usage?.completion_tokens),
    durationMs: Date.now() - startedAt,
    ...(memoHit ? { memoHit: true as const } : {}),
  });
  const parsed = parseGatewayChatResponse(payload, errorNamespace);
  linkModelResponse(parsed, record);
  return parsed;
}

async function chatRequest(
  config: OllamaRuntimeConfig,
  input: ChatRequestInput,
): Promise<ChatResponse> {
  // One terminal failure record per chat attempt, at the dispatch boundary, so
  // every transport is covered once. Elapsed is measured here (≈ the transport
  // start); success is already recorded by reportModelUsage.
  const startedAt = Date.now();
  try {
    if (input.transport === "ollama") {
      return await ollamaChatRequest(config, input);
    }
    const identity = chatModelIdentity(config);
    if (identity.provider === "vercel-ai-gateway") {
      return await gatewayChatRequest(config, {
        ...input,
        model: identity.model,
      });
    }
    return await ollamaChatRequest(config, {
      ...input,
      model: identity.model,
    });
  } catch (error) {
    reportAttemptFailure(input.operation, "chat", input.model, startedAt, error);
    throw error;
  }
}

export async function visionStructuredChat<Output>(
  config: OllamaRuntimeConfig,
  schema: z.ZodType<Output>,
  input: {
    system: string;
    prompt: string;
    imageBase64: string;
    numPredict?: number;
    operation?: string;
  },
): Promise<Output> {
  const payload = await chatRequest(config, {
    model: config.OLLAMA_VISION_MODEL,
    messages: [
        { role: "system", content: input.system },
        {
          role: "user",
          content: input.prompt,
          images: [input.imageBase64],
        },
      ],
    format: z.toJSONSchema(schema),
    think: false,
    numPredict: input.numPredict ?? 2_048,
    errorNamespace: "OLLAMA_VISION",
    operation: input.operation,
    transport: "ollama",
  });
  if (!payload.message?.content) {
    throw new Error(
      payload.done_reason === "length"
        ? "OLLAMA_VISION_OUTPUT_BUDGET_EXHAUSTED"
        : "OLLAMA_VISION_RESPONSE_EMPTY",
    );
  }
  if (payload.done_reason === "length") {
    throw new Error("OLLAMA_VISION_OUTPUT_BUDGET_EXHAUSTED");
  }
  try {
    return parseStructuredContent(schema, payload.message.content);
  } catch {
    throw new Error("OLLAMA_VISION_STRUCTURED_OUTPUT_INVALID");
  }
}

export async function visionText(
  config: OllamaRuntimeConfig,
  input: {
    system: string;
    prompt: string;
    imageBase64: string;
    numPredict?: number;
    operation?: string;
  },
) {
  const payload = await chatRequest(config, {
    model: config.OLLAMA_VISION_MODEL,
    messages: [
        { role: "system", content: input.system },
        {
          role: "user",
          content: input.prompt,
          images: [input.imageBase64],
        },
      ],
    think: false,
    numPredict: input.numPredict ?? 1_024,
    errorNamespace: "OLLAMA_VISION",
    operation: input.operation,
    transport: "ollama",
  });
  const content = payload.message?.content?.trim();
  if (!content) throw new Error("OLLAMA_VISION_RESPONSE_EMPTY");
  if (payload.done_reason === "length") {
    throw new Error("OLLAMA_VISION_OUTPUT_BUDGET_EXHAUSTED");
  }
  return content;
}

export function parseStructuredContent<Output>(
  schema: z.ZodType<Output>,
  content: string,
  envelopeSchema: z.ZodType = schema,
): Output {
  let decoded: unknown;
  const trimmed = content.trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  const jsonCandidates = [
    trimmed,
    ...(firstBrace >= 0 && lastBrace > firstBrace
      ? [trimmed.slice(firstBrace, lastBrace + 1)]
      : []),
  ].filter((candidate, index, values) => values.indexOf(candidate) === index);
  // Every bounded candidate gets an exact JSON.parse before any jsonrepair
  // rewrite: repairing the whole fenced/prose-wrapped text first could
  // "succeed" with a schema-valid wrong value (a trailing fence swallowed into
  // the last string) while the brace-sliced candidate parsed exactly
  // (parse-structured.property.test.ts). Then a candidate holding several
  // complete values is decoded exactly too, before jsonrepair's own
  // newline-delimited repair can misread one of their strings.
  //
  // Any other text holding two or more complete top-level answers (objects,
  // or arrays holding an object; copies separated only by spaces, each in its
  // own fence, or with prose between) never reaches jsonrepair: it can merge two copies into one schema-valid
  // object with a corrupted extra item. Such a text is refused as
  // OLLAMA_STRUCTURED_JSON_INVALID, the code an undecodable answer already
  // gets; every caller repairs and retries it as it does a schema failure
  // (docs/pipeline.md). Which value the answer meant is the model's to say,
  // so nothing is chosen or joined here.
  // STRUCTURED_REJECT_MULTIPLE_VALUES=0 restores jsonrepair for these texts.
  let severalValues: boolean | undefined;
  let decodeError = true;
  for (const decode of [
    JSON.parse,
    parseExactJsonSequence,
    (text: string) => {
      severalValues ??=
        process.env.STRUCTURED_REJECT_MULTIPLE_VALUES !== "0" &&
        holdsSeveralJsonAnswers(trimmed);
      if (severalValues) throw new Error("SEVERAL_JSON_VALUES");
      return JSON.parse(jsonrepair(text));
    },
  ]) {
    for (const jsonCandidate of jsonCandidates) {
      try {
        decoded = decode(jsonCandidate);
        decodeError = false;
        break;
      } catch {
        // Try the next bounded candidate.
      }
    }
    if (!decodeError) break;
  }
  if (decodeError) throw new Error("OLLAMA_STRUCTURED_JSON_INVALID");
  let parsed = schema.safeParse(decoded);
  if (!parsed.success) {
    const recovered = recoverArrayEnvelope(envelopeSchema, decoded);
    if (recovered !== null) parsed = schema.safeParse(recovered);
  }
  if (!parsed.success) {
    const valueShape = (value: unknown) => {
      if (value === null) return "NULL";
      if (Array.isArray(value)) return "ARRAY";
      if (typeof value !== "object") return typeof value;
      const keys = Object.keys(value as Record<string, unknown>)
        .sort()
        .slice(0, 8);
      return keys.length > 0 ? `OBJECT_${keys.join("_")}` : "OBJECT_EMPTY";
    };
    const typeAtPath = (path: PropertyKey[]) => {
      let value: unknown = decoded;
      for (const segment of path) {
        if (value === null || typeof value !== "object") return typeof value;
        value = (value as Record<PropertyKey, unknown>)[segment];
      }
      if (value === null) return "null";
      if (Array.isArray(value)) return "array";
      return typeof value;
    };
    const keysAtParent = (path: PropertyKey[]) => {
      let value: unknown = decoded;
      for (const segment of path.slice(0, -1)) {
        if (value === null || typeof value !== "object") return "NONE";
        value = (value as Record<PropertyKey, unknown>)[segment];
      }
      if (value === null || typeof value !== "object") return "NONE";
      return Object.keys(value).sort().join(",");
    };
    const issueSummary = parsed.error.issues
      .slice(0, 3)
      .map(
        (issue) =>
          `${issue.path.join(".") || "ROOT"}:${issue.code}:${typeAtPath(issue.path)}:KEYS_${keysAtParent(issue.path)}`,
      )
      .join("__")
      .toLocaleUpperCase()
      .replace(/[^A-Z0-9_:.-]/g, "_");
    const rootShape = Array.isArray(decoded)
      ? `ARRAY_${decoded.slice(0, 8).map(valueShape).join("__")}`
      : decoded && typeof decoded === "object"
        ? Object.entries(decoded as Record<string, unknown>)
            .sort(([left], [right]) => left.localeCompare(right))
            .slice(0, 8)
            .map(([key, value]) => `${key}:${valueShape(value)}`)
            .join("__")
        : valueShape(decoded);
    throw new Error(
      `OLLAMA_STRUCTURED_SCHEMA_INVALID:${issueSummary}:ROOT_${rootShape}`
        .toLocaleUpperCase()
        .replace(/[^A-Z0-9_:.-]/g, "_"),
      { cause: parsed.error },
    );
  }
  return parsed.data;
}

/**
 * Decode two or more complete JSON objects/arrays written one after another
 * (an answer emitted twice, or envelope fragments) as a root array, parsing
 * each value with exact JSON.parse. jsonrepair joins the same newline- or
 * comma-separated values, but its string heuristics misread valid strings: a
 * string ending in an unclosed bracket just before its closer ("/[" then "]")
 * is reopened, and a "/" in it can then swallow the boundary between values,
 * merging both copies into one schema-valid object with corrupted strings
 * that no repeated-fragment check can see. Separators are limited to what
 * jsonrepair's newline-delimited repair also accepts (whitespace holding a
 * newline, or one comma), so only its misreadings change. Throws when the text
 * is anything else.
 */
function parseExactJsonSequence(text: string): unknown[] {
  const isWhitespace = (char: string | undefined) =>
    char === " " || char === "\t" || char === "\n" || char === "\r";
  const values: unknown[] = [];
  let index = 0;
  while (index < text.length) {
    if (values.length > 0) {
      const separatorStart = index;
      while (isWhitespace(text[index])) index++;
      if (index >= text.length) break;
      const comma = text[index] === ",";
      if (comma) {
        index++;
        while (isWhitespace(text[index])) index++;
      } else if (!text.slice(separatorStart, index).includes("\n")) {
        throw new Error("NOT_A_JSON_SEQUENCE");
      }
    }
    if (text[index] !== "{" && text[index] !== "[") {
      throw new Error("NOT_A_JSON_SEQUENCE");
    }
    const start = index;
    index = jsonSpanEnd(text, start);
    // An unbalanced or mismatched value fails here: JSON.parse is the judge.
    values.push(JSON.parse(text.slice(start, index)));
  }
  if (values.length < 2) throw new Error("NOT_A_JSON_SEQUENCE");
  return values;
}

/**
 * The index just past the object/array opening at `start`, by bracket depth
 * outside JSON strings, or `text.length` when it never closes. Bracket kinds
 * are not matched; callers judge the span with exact JSON.parse.
 */
function jsonSpanEnd(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index++;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === "{" || char === "[") {
      depth++;
    } else if ((char === "}" || char === "]") && --depth === 0) {
      return index + 1;
    }
  }
  return text.length;
}

/**
 * Whether two or more complete answer-shaped JSON values stand at the top
 * level of `text`. Callers pass the whole trimmed answer, never the
 * first-to-last-brace slice: that slice strips a root array's brackets and
 * would expose its elements as separate values.
 *
 * A top-level span opens at "{" or "[" outside any other span and runs to its
 * closer at depth zero (outside JSON strings). It counts only when it passes
 * exact JSON.parse and is an object, or an array holding an object, so a
 * scalar array such as a "[1]" citation in prose never counts. Text between
 * spans is skipped unread. A span that closes but does not parse is skipped
 * whole, so one malformed answer's nested objects never count; a span that
 * never closes ends the scan.
 *
 * Known limit: an unescaped quote can close a malformed object early and
 * expose two later object members, which then count. That answer is refused
 * and repaired by the model, not merged.
 */
function holdsSeveralJsonAnswers(text: string): boolean {
  let complete = 0;
  for (let index = 0; index < text.length; ) {
    if (text[index] !== "{" && text[index] !== "[") {
      index++;
      continue;
    }
    const end = jsonSpanEnd(text, index);
    try {
      const value: unknown = JSON.parse(text.slice(index, end));
      const answerShaped = Array.isArray(value)
        ? value.some(isPlainJsonObject)
        : isPlainJsonObject(value);
      if (answerShaped && ++complete >= 2) return true;
    } catch {
      // Malformed or unterminated: not a complete value.
    }
    index = end;
  }
  return false;
}

function isPlainJsonObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

type JsonSchemaNode = {
  type?: string;
  properties?: Record<string, JsonSchemaNode>;
  required?: string[];
  items?: JsonSchemaNode;
};

/**
 * Ollama occasionally obeys every item contract but drops the outer object,
 * returning one root array. Recover that envelope without another generative
 * call. For multi-array contracts, partition items by the required fields in
 * the response-format schema; reject ambiguous items rather than guessing.
 */
function recoverArrayEnvelope(
  envelopeSchema: z.ZodType,
  decoded: unknown,
): Record<string, unknown> | null {
  const values = Array.isArray(decoded)
    ? decoded
    : decoded &&
        typeof decoded === "object" &&
        Object.keys(decoded).length > 0 &&
        Object.keys(decoded).every((key) => /^\d+$/u.test(key))
      ? Object.entries(decoded)
          .sort(([left], [right]) => Number(left) - Number(right))
          .map(([, value]) => value)
      : null;
  if (!values) return null;

  const jsonSchema = z.toJSONSchema(envelopeSchema) as JsonSchemaNode;
  const arrayProperties = Object.entries(jsonSchema.properties ?? {}).filter(
    ([, property]) => property.type === "array",
  );
  if (arrayProperties.length === 0) return null;

  const envelope = Object.fromEntries(
    arrayProperties.map(([name]) => [name, [] as unknown[]]),
  );
  if (values.length === 0) return envelope;
  const arrayPropertyNames = new Set(
    arrayProperties.map(([name]) => name),
  );
  const fragmentedEnvelopes = values.every((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    const entries = Object.entries(value);
    return (
      entries.length > 0 &&
      entries.every(
        ([name, items]) =>
          arrayPropertyNames.has(name) && Array.isArray(items),
      )
    );
  });
  if (fragmentedEnvelopes) {
    // Fragments partition one envelope's items. An item that is byte-identical
    // to an item of an EARLIER fragment means the answer was repeated (jsonrepair
    // turns '{...}\n{...}' into a two-element array), not fragmented: merging
    // would silently duplicate every repeated item. Refuse that root so the
    // existing schema repair/retry path asks for one JSON object. Exact
    // equality only; duplicates inside one fragment are the model's own array
    // and pass through unchanged. STRUCTURED_REJECT_REPEATED_FRAGMENTS=0
    // restores concatenation.
    if (process.env.STRUCTURED_REJECT_REPEATED_FRAGMENTS !== "0") {
      const earlierItems = new Set<string>();
      for (const value of values as Array<Record<string, unknown[]>>) {
        const fragmentItems = Object.entries(value).flatMap(([name, items]) =>
          items.map((item) => `${name}\u0000${JSON.stringify(item)}`),
        );
        if (fragmentItems.some((item) => earlierItems.has(item))) return null;
        for (const item of fragmentItems) earlierItems.add(item);
      }
    }
    for (const value of values as Array<Record<string, unknown[]>>) {
      for (const [name, items] of Object.entries(value)) {
        (envelope[name] as unknown[]).push(...items);
      }
    }
    return envelope;
  }
  if (arrayProperties.length === 1) {
    envelope[arrayProperties[0]![0]] = values;
    return envelope;
  }

  for (const value of values) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }
    const valueKeys = new Set(Object.keys(value));
    const ranked = arrayProperties
      .map(([name, property]) => {
        const required =
          property.items?.required ??
          Object.keys(property.items?.properties ?? {});
        const matched = required.filter((key) => valueKeys.has(key)).length;
        return {
          name,
          matched,
          score: required.length > 0 ? matched / required.length : 0,
        };
      })
      .filter((candidate) => candidate.matched > 0)
      .sort(
        (left, right) =>
          right.score - left.score || right.matched - left.matched,
      );
    const winner = ranked[0];
    const runnerUp = ranked[1];
    if (
      !winner ||
      (runnerUp &&
        winner.score === runnerUp.score &&
        winner.matched === runnerUp.matched)
    ) {
      return null;
    }
    (envelope[winner.name] as unknown[]).push(value);
  }
  return envelope;
}

export interface StructuredChatOptions<Output = unknown> {
  think?: false | "low" | "medium" | "high";
  numPredict?: number;
  /**
   * Ollama context window for long single-request prompts. Absent keeps the
   * request unchanged (the runtime's default window).
   */
  numContext?: number;
  maxRepairs?: number;
  /** May reduce, but never raise, the repository-wide retry ceiling. */
  maxRetries?: number;
  /** Blocking owners can request the full whole-operation timeout budget. */
  timeoutMaxRetries?: number;
  /**
   * Narrows which failures get whole-operation retries, as in
   * `retryTransientModelOperation`. A caller with a cheaper fallback than a
   * re-roll excludes that failure so it falls through at once.
   */
  isRetryable?: (error: unknown) => boolean;
  /**
   * Per-call seed override. When absent, each whole-operation retry keeps the
   * default deterministic ladder (42 + retryIndex). A caller that owns its own
   * retry group (the focused component-kind review) supplies the ladder itself
   * so a fresh retry never replays the exhausted seed.
   */
  seed?: number;
  /**
   * Caller-supplied acceptance check run after schema parse. A throw is a
   * validation failure and enters the same repair path as a schema failure,
   * with `repairFeedback` supplying the repair prompt for the thrown error.
   */
  validateOutput?: (output: Output) => void;
  /** Maps a validation failure to an exact repair prompt; null declines. */
  repairFeedback?: (error: unknown) => string | null;
  formatSchema?: z.ZodType;
  timeoutMs?: number;
  operation?: string;
  /** Private diagnostic hook. It observes invalid generated content only. */
  onInvalidOutput?: (event: {
    operation: string;
    seed: number;
    repairAttempt: number;
    content: string;
    error: unknown;
  }) => void;
}

function normalizedStructuredFailureCode(error: unknown) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  return (
    message.match(/^([A-Z][A-Z0-9_]*)(?=:|$)/u)?.[1] ??
    "OLLAMA_STRUCTURED_OUTPUT_INVALID"
  );
}

function reportPrivateInvalidOutput(event: {
  operation: string;
  content: string;
  error: unknown;
}) {
  if (process.env.INGEST_DEBUG !== "1") return;
  try {
    process.stdout.write(
      `${JSON.stringify({
        stage: "structured_chat_invalid_output",
        operation: event.operation,
        failureCode: normalizedStructuredFailureCode(event.error),
        contentHead: event.content.slice(0, 600),
      })}\n`,
    );
  } catch {
    // Private diagnostics observe invalid output. They never alter repair,
    // retry, or terminal failure control flow.
  }
}

async function structuredChatAttempt<Output>(
  config: OllamaRuntimeConfig,
  schema: z.ZodType<Output>,
  messages: ChatMessage[],
  options: StructuredChatOptions<Output>,
  retryIndex: number,
): Promise<Output> {
  const responseSchema = z.toJSONSchema(
    options.formatSchema ?? schema,
  );
  const history = withResponseSchemaContract(
    messages,
    responseSchema,
  );
  const maxAttempts = (options.maxRepairs ?? 1) + 1;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const payload = await chatRequest(config, {
      model: chatModelIdentity(config).model,
      messages: history,
      format: responseSchema,
      think: options.think ?? "low",
      numPredict: options.numPredict ?? 8_192,
      ...(options.numContext ? { numContext: options.numContext } : {}),
      // Temperature remains zero for stable structured output. Each
      // whole-operation retry sends a different seed, but at temperature 0
      // that does not guarantee a different generation: identical content
      // across six reseeded retries has been recorded. A retry is a fresh
      // attempt, not a different decoding path.
      seed: options.seed ?? 42 + retryIndex,
      timeoutMs: options.timeoutMs,
      errorNamespace: "OLLAMA_STRUCTURED",
      operation: options.operation,
    });
    if (!payload.message?.content) {
      throw new Error(
        payload.done_reason === "length"
          ? "OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED"
        : "OLLAMA_STRUCTURED_RESPONSE_EMPTY",
      );
    }
    if (payload.done_reason === "length") {
      throw new Error("OLLAMA_STRUCTURED_OUTPUT_BUDGET_EXHAUSTED");
    }
    try {
      const output = parseStructuredContent(
        schema,
        payload.message.content,
        options.formatSchema ?? schema,
      );
      options.validateOutput?.(output);
      return output;
    } catch (error) {
      rejectModelResponse(payload, normalizedStructuredFailureCode(error));
      const invalidOutput = {
        operation: options.operation ?? "structured_chat",
        seed: options.seed ?? 42 + retryIndex,
        repairAttempt: attempt,
        content: payload.message.content,
        error,
      };
      reportPrivateInvalidOutput(invalidOutput);
      try {
        options.onInvalidOutput?.(invalidOutput);
      } catch {
        // Diagnostics never alter model control flow.
      }
      const structuredFailure =
        error instanceof Error &&
        error.message.startsWith("OLLAMA_STRUCTURED_");
      if (attempt === maxAttempts - 1) {
        throw error;
      }
      const repairFeedback = options.repairFeedback?.(error) ?? null;
      if (!structuredFailure && repairFeedback === null) throw error;
      history.push(payload.message, {
        role: "user",
        content:
          repairFeedback ??
          "Repair the preceding answer. Return only one JSON object that exactly satisfies the supplied response schema. Do not add prose or fences.",
      });
    }
  }
  throw new Error("OLLAMA_STRUCTURED_REPAIR_EXHAUSTED");
}

export async function structuredChat<Output>(
  config: OllamaRuntimeConfig,
  schema: z.ZodType<Output>,
  messages: ChatMessage[],
  options: StructuredChatOptions<Output> = {},
): Promise<Output> {
  return retryTransientModelOperation(
    (retryIndex) =>
      structuredChatAttempt(
        config,
        schema,
        messages,
        options,
        retryIndex,
      ),
    {
      operation: options.operation ?? "structured_chat",
      maxRetries: options.maxRetries,
      timeoutMaxRetries: options.timeoutMaxRetries,
      isRetryable: options.isRetryable,
    },
  );
}

/** One memo frame per conversation, so unwrapped callers commit only a finished agent. */
export async function structuredAgentChat<Output>(
  ...args: Parameters<typeof structuredAgentConversation<Output>>
): Promise<Output> {
  return modelCallMemoFrame(() => structuredAgentConversation(...args));
}

async function structuredAgentConversation<Output>(
  config: OllamaRuntimeConfig,
  schema: z.ZodType<Output>,
  messages: ChatMessage[],
  tools: readonly unknown[],
  executeTool: (name: string, argumentsValue: unknown) => Promise<unknown>,
  options: {
    maxTurns?: number;
    maxCallsPerToolSignature?: number;
    numContext?: number;
    seed?: number;
    /**
     * Per-turn transport deadline. Pipeline agents keep the long default; an
     * interactive caller with a reader waiting on the response bounds it.
     */
    timeoutMs?: number;
    operation?: string;
    onTrace?: (event: StructuredAgentTraceEvent) => void;
    /** The decision is returned as content, not committed by tools. After a
     * content final, keep repair/readiness turns schema-constrained. Use only
     * when readiness supplies missing evidence rather than demanding tools. */
    contentFinal?: boolean;
    /** Reserve completion turns for content finals with readiness checks.
     * Defaults on; false restores the former full lookup budget. */
    contentFinalPhaseReserve?: boolean;
    finalReadiness?: () =>
      | { ready: true }
      | {
          ready: false;
          feedback: string;
          progressKey?: string;
        };
    /**
     * Thinking level for turns sent without a `format` constraint (the
     * tool-enabled working turns of a finalReadiness agent). Default false.
     * Some models (measured: inkling-2-mini) still open a thinking channel on
     * unconstrained turns under think:false; the server discards it, so the
     * reasoning is invisible and can repeat until the output budget is spent.
     * Constrained turns keep think:false.
     */
    unconstrainedTurnThink?: false | "low" | "medium" | "high";
    /**
     * Output ceiling for those unconstrained working turns (default 12,288;
     * schema-constrained turns keep 12,288). A stop at this ceiling after the
     * required work is done gets the forced final turn below, whose request
     * does not include the stopped turn, so the ceiling changes only how long
     * a stopped turn runs, never what the final turn sees.
     */
    unconstrainedTurnNumPredict?: number;
  } = {},
): Promise<Output> {
  // Preserve controller events as they occur, including the final tool before a crash.
  const onTrace = options.onTrace;
  options = { ...options, onTrace: (event) => {
    auditRecord("agent_event", event);
    onTrace?.(event);
  } };
  const responseSchema = z.toJSONSchema(schema);
  const history = withResponseSchemaContract(
    messages,
    responseSchema,
  );
  let repairAttempts = 0;
  let toolArgumentRepairUsed = false;
  const batchArgumentRepair = process.env.AGENT_TOOL_BATCH_REPAIR !== "0";
  let toolsEnabled = true;
  let usedTools = false;
  const toolCallCounts = new Map<string, number>();
  const declaredToolNames = new Set(
    tools.flatMap((tool) => {
      if (!tool || typeof tool !== "object") return [];
      const candidate = tool as {
        function?: { name?: unknown };
      };
      return typeof candidate.function?.name === "string"
        ? [candidate.function.name]
        : [];
    }),
  );
  const maxTurns = options.maxTurns ?? 64;
  const maxCallsPerToolSignature =
    options.maxCallsPerToolSignature ?? 2;
  const maxIncompleteTerminalsPerProgressState = 2;
  const contentFinalPhaseReserve =
    options.contentFinalPhaseReserve ??
    process.env.CONTENT_FINAL_PHASE_RESERVE !== "0";
  // A content-final agent needs room for its decision, a schema repair,
  // required source feedback, and a corrected decision within maxTurns.
  const contentFinalTurns = 4;
  const forceFinalFeedback =
    "The lookup phase is complete. Do not call more tools. Return the best supported final JSON now; omit anything unresolved.";
  const contentFinalFeedback =
    "The optional lookup phase is complete. Do not call more tools. Return one final JSON object that satisfies the response schema and includes every required disposition. Preserve uncertainty where the schema allows it. The controller will check required work and provide any corrective feedback before acceptance.";
  const repeatedCallFeedback =
    "You repeated an identical fixed-boundary lookup. Its result cannot change. Do not call more tools; return the best supported final JSON now and omit unresolved mappings.";
  const lengthRecoveryFeedback =
    "Your previous reply reached the output limit without returning an answer. The required inspection is complete. Do not call more tools. Return one final JSON object that satisfies the response schema now, with a decision for every required item.";
  // "0" restores failing the operation on any output-budget stop.
  const lengthRecovery = process.env.AGENT_LENGTH_RECOVERY !== "0";
  let lengthRecoveryUsed = false;
  let incompleteProgressKey: string | null = null;
  let incompleteTerminalCount = 0;
  if (maxTurns < 4) {
    throw new Error("OLLAMA_AGENT_MAX_TURNS_INVALID");
  }
  if (maxCallsPerToolSignature < 1) {
    throw new Error("OLLAMA_AGENT_REPEAT_LIMIT_INVALID");
  }
  const incompleteReadiness = () => {
    const readiness = options.finalReadiness?.();
    return readiness && !readiness.ready
      ? readiness
      : null;
  };
  const recordIncompleteTerminal = (
    readiness: {
      ready: false;
      feedback: string;
      progressKey?: string;
    },
  ) => {
    const progressKey =
      readiness.progressKey ?? readiness.feedback;
    if (progressKey === incompleteProgressKey) {
      incompleteTerminalCount += 1;
    } else {
      incompleteProgressKey = progressKey;
      incompleteTerminalCount = 1;
    }
    if (
      incompleteTerminalCount >
      maxIncompleteTerminalsPerProgressState
    ) {
      throw new Error("OLLAMA_AGENT_REQUIRED_WORK_STALLED");
    }
  };

  for (let turn = 0; turn < maxTurns; turn += 1) {
    const reserveContentFinal =
      contentFinalPhaseReserve &&
      options.contentFinal &&
      options.finalReadiness;
    if (
      toolsEnabled &&
      (reserveContentFinal
        ? turn >= maxTurns - contentFinalTurns
        : !options.finalReadiness && turn >= maxTurns - 2)
    ) {
      const feedback = reserveContentFinal
        ? contentFinalFeedback
        : forceFinalFeedback;
      options.onTrace?.({
        phase: "control",
        turn: turn + 1,
        action: "force_final",
        reason: "turn_ceiling",
        feedback,
      });
      process.stdout.write(
        `${JSON.stringify({
          stage: "structured_agent_control",
          action: "force_final",
          reason: "turn_ceiling",
          turn: turn + 1,
          maxTurns,
          at: new Date().toISOString(),
        })}\n`,
      );
      history.push({
        role: "user",
        content: feedback,
      });
      toolsEnabled = false;
    }
    const constrained = !(toolsEnabled && options.finalReadiness);
    const payload = await chatRequest(config, {
      model: chatModelIdentity(config).model,
      messages: history,
      tools: toolsEnabled ? tools : undefined,
      // Constrain the structured `format` only when the model is producing its
      // final answer as content. Tool-driven agents (those with a
      // finalReadiness gate — identity review, component review) do their real
      // work through tools and use a trivial completion schema; applying that
      // schema as `response_format` on tool-enabled turns forces a strict
      // structured-decoding model to emit the completion immediately instead of
      // calling any tool, which stalls the agent for every such model
      // (OLLAMA_AGENT_REQUIRED_WORK_STALLED). Leave working turns unconstrained
      // so the model can call tools; the forced-final turn runs with tools
      // disabled and is constrained normally. Content-final agents (the
      // resolver, which has no finalReadiness) are unaffected. A content-final
      // controller with readiness can select contentFinal: its optional lookup
      // stays unconstrained, then repair/supplied-evidence turns close tools
      // and use the response schema instead of unconstrained generation.
      format: constrained ? responseSchema : undefined,
      think: constrained
        ? false
        : (options.unconstrainedTurnThink ?? false),
      numPredict: constrained
        ? 12_288
        : (options.unconstrainedTurnNumPredict ?? 12_288),
      numContext:
        options.numContext ?? structuredAgentContextWindow,
      seed: options.seed,
      timeoutMs: options.timeoutMs,
      errorNamespace: "OLLAMA_AGENT",
      operation: options.operation,
    });
    // An unconstrained turn that spends the whole output budget after the
    // required work is done gets ONE schema-constrained answer turn (no tools,
    // no thinking channel) instead of failing the operation. Measured: inkling
    // reasoning on an undecided component-review candidate repeated a fixed
    // passage until the budget ended, byte-identically on every whole retry
    // (seeds have no effect at temperature 0). The model still makes the
    // decision; the controller only closes the turn shape that looped.
    const recoverLength =
      payload.done_reason === "length" &&
      lengthRecovery &&
      !lengthRecoveryUsed &&
      !constrained &&
      options.finalReadiness !== undefined &&
      incompleteReadiness() === null;
    if (!payload.message && !recoverLength) {
      throw new Error(
        payload.done_reason === "length"
          ? "OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED"
          : "OLLAMA_AGENT_RESPONSE_EMPTY",
      );
    }
    options.onTrace?.({
      phase: "assistant",
      turn: turn + 1,
      toolsEnabled,
      doneReason: payload.done_reason ?? null,
      content: payload.message?.content ?? null,
      toolCalls: payload.message?.tool_calls ?? [],
    });
    if (recoverLength) {
      rejectModelResponse(payload, "length");
      lengthRecoveryUsed = true;
      options.onTrace?.({
        phase: "control",
        turn: turn + 1,
        action: "force_final",
        reason: "unconstrained_output_budget",
        feedback: lengthRecoveryFeedback,
      });
      process.stdout.write(
        `${JSON.stringify({
          stage: "structured_agent_control",
          action: "force_final",
          reason: "unconstrained_output_budget",
          operation: options.operation ?? null,
          turn: turn + 1,
          at: new Date().toISOString(),
        })}\n`,
      );
      history.push({ role: "user", content: lengthRecoveryFeedback });
      toolsEnabled = false;
      continue;
    }
    if (payload.done_reason === "length" || !payload.message) {
      throw new Error("OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED");
    }

    const toolCalls = payload.message.tool_calls ?? [];
    if (reserveContentFinal && !toolsEnabled && toolCalls.length > 0) {
      // A tool call in a schema-only response is a malformed model reply;
      // never execute an optional lookup after closing the lookup phase.
      throw new Error("OLLAMA_AGENT_RESPONSE_INVALID");
    }
    if (toolCalls.length === 0) {
      const readiness = incompleteReadiness();
      if (readiness) {
        const progressed =
          (readiness.progressKey ?? readiness.feedback) !== incompleteProgressKey;
        recordIncompleteTerminal(readiness);
        // A content-final controller can supply new required evidence after a
        // valid repaired answer. That new answer phase gets its own one-shot
        // schema repair; repeated failures at the same progress state do not.
        // Tool-committed agents retain their original per-operation budget.
        if (options.contentFinal && progressed) repairAttempts = 0;
        options.onTrace?.({
          phase: "control",
          turn: turn + 1,
          action: "continue_required_work",
          reason: "application_incomplete",
          feedback: readiness.feedback,
          progressKey: readiness.progressKey,
        });
        history.push(payload.message, {
          role: "user",
          content: readiness.feedback,
        });
        toolsEnabled = !options.contentFinal;
        continue;
      }
      if (!payload.message.content) {
        if (toolsEnabled && usedTools) {
          rejectModelResponse(payload, "empty");
          const feedback = reserveContentFinal
            ? contentFinalFeedback
            : forceFinalFeedback;
          options.onTrace?.({
            phase: "control",
            turn: turn + 1,
            action: "force_final",
            reason: "model_ended_lookup",
            feedback,
          });
          history.push(payload.message, {
            role: "user",
            content: feedback,
          });
          toolsEnabled = false;
          continue;
        }
        throw new Error(
          payload.done_reason === "length"
            ? "OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED"
          : "OLLAMA_AGENT_FINAL_RESPONSE_EMPTY",
        );
      }
      try {
        return parseStructuredContent(schema, payload.message.content);
      } catch (error) {
        rejectModelResponse(payload, normalizedStructuredFailureCode(error));
        options.onTrace?.({
          phase: "final_parse_error",
          turn: turn + 1,
          error: error instanceof Error ? error.message : "UNKNOWN",
        });
        if (
          !(error instanceof Error) ||
          !error.message.startsWith("OLLAMA_STRUCTURED_") ||
          repairAttempts >= 1
        ) {
          throw error;
        }
        repairAttempts += 1;
        if (options.contentFinal) toolsEnabled = false;
        history.push(payload.message, {
          role: "user",
          content:
            "Repair the preceding answer. Return only one JSON object that exactly satisfies the supplied response schema. Preserve supported content but add no prose or fences." +
            (options.contentFinal
              ? ` Validation error: ${error.message}` +
                (error.cause instanceof z.ZodError
                  ? ` Schema issues: ${JSON.stringify(error.cause.issues.slice(0, 3).map(({ path, message }) => ({ path, message })))}`
                  : "")
              : ""),
        });
        continue;
      }
    }

    history.push(payload.message);
    usedTools = true;
    let forceFinalResponse = false;
    // Every call in this response was emitted before any of its error results
    // could reach the model. One batch shares one corrective model turn.
    const repairUsedBeforeBatch = toolArgumentRepairUsed;
    for (const call of toolCalls) {
      if (!declaredToolNames.has(call.function.name)) {
        throw new Error("OLLAMA_TOOL_NAME_INVALID");
      }
      let argumentsValue: unknown;
      try {
        argumentsValue =
          typeof call.function.arguments === "string"
            ? JSON.parse(call.function.arguments)
            : call.function.arguments;
      } catch {
        rejectModelResponse(payload, "OLLAMA_TOOL_ARGUMENTS_JSON_INVALID");
        options.onTrace?.({
          phase: "tool_error",
          turn: turn + 1,
          toolName: call.function.name,
          arguments: call.function.arguments,
          error: "OLLAMA_TOOL_ARGUMENTS_JSON_INVALID",
        });
        if (batchArgumentRepair ? repairUsedBeforeBatch : toolArgumentRepairUsed) {
          throw new Error("OLLAMA_TOOL_ARGUMENTS_JSON_INVALID");
        }
        toolArgumentRepairUsed = true;
        const result = {
          status: "invalid_arguments",
          issues: [{
            path: [],
            code: "invalid_json",
            message: "Tool arguments were not valid JSON.",
          }],
          instruction:
            "Repair the arguments and call this tool once more. Use one valid JSON object with only the declared parameter names and values.",
        };
        options.onTrace?.({
          phase: "tool_result",
          turn: turn + 1,
          toolName: call.function.name,
          arguments: call.function.arguments,
          result,
        });
        history.push({
          role: "tool",
          tool_name: call.function.name,
          ...(call.id ? { tool_call_id: call.id } : {}),
          content: JSON.stringify(result),
        });
        continue;
      }
      const signature = structuredAgentToolCallSignature(
        call.function.name,
        argumentsValue,
      );
      const callCount = (toolCallCounts.get(signature) ?? 0) + 1;
      toolCallCounts.set(signature, callCount);
      let result: unknown;
      try {
        result = await executeTool(
          call.function.name,
          argumentsValue,
        );
      } catch (error) {
        options.onTrace?.({
          phase: "tool_error",
          turn: turn + 1,
          toolName: call.function.name,
          arguments: argumentsValue,
          error: error instanceof Error ? error.message : "UNKNOWN",
        });
        if (error instanceof z.ZodError) {
          rejectModelResponse(payload, "OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID");
          // Invalid model-generated arguments are not a trusted tool failure.
          // Give the agent one in-context repair opportunity before escalating
          // to the whole-operation retry boundary. Restarting immediately
          // discards useful inspected state and tends to reproduce the same
          // malformed call on every retry.
          if (batchArgumentRepair ? repairUsedBeforeBatch : toolArgumentRepairUsed) {
            throw new Error("OLLAMA_TOOL_ARGUMENTS_SCHEMA_INVALID", {
              cause: error,
            });
          }
          toolArgumentRepairUsed = true;
          result = {
            status: "invalid_arguments",
            issues: error.issues.map((issue) => ({
              path: issue.path,
              code: issue.code,
              message: issue.message,
            })),
            instruction:
              "Repair the arguments and call this tool once more. Use only the declared parameter names and values.",
          };
        } else {
          // Tool execution is trusted orchestration. Preserve its original
          // classification so deterministic source, provenance, visibility,
          // and database failures are not mistaken for transient model errors.
          throw error;
        }
      }
      options.onTrace?.({
        phase: "tool_result",
        turn: turn + 1,
        toolName: call.function.name,
        arguments: argumentsValue,
        result,
      });
      history.push({
        role: "tool",
        tool_name: call.function.name,
        ...(call.id ? { tool_call_id: call.id } : {}),
        content: JSON.stringify(
          callCount > 1
            ? repeatedToolResult(result, callCount)
            : result,
        ),
      });
      if (callCount >= maxCallsPerToolSignature) {
        forceFinalResponse = true;
      }
    }
    // Deliver argument feedback before a repeated-lookup guard closes tools.
    // The next invalid batch still exhausts the same single repair allowance.
    if (batchArgumentRepair && !repairUsedBeforeBatch && toolArgumentRepairUsed) continue;
    if (forceFinalResponse) {
      const readiness = incompleteReadiness();
      if (readiness) {
        recordIncompleteTerminal(readiness);
        options.onTrace?.({
          phase: "control",
          turn: turn + 1,
          action: "continue_required_work",
          reason: "repeated_fixed_boundary_call",
          feedback: readiness.feedback,
          progressKey: readiness.progressKey,
        });
        history.push({
          role: "user",
          content: readiness.feedback,
        });
        toolsEnabled = true;
      } else if (!options.finalReadiness || reserveContentFinal) {
        const feedback = reserveContentFinal
          ? contentFinalFeedback
          : repeatedCallFeedback;
        options.onTrace?.({
          phase: "control",
          turn: turn + 1,
          action: "force_final",
          reason: "repeated_fixed_boundary_call",
          feedback,
        });
        process.stdout.write(
          `${JSON.stringify({
            stage: "structured_agent_control",
            action: "force_final",
            reason: "repeated_fixed_boundary_call",
            at: new Date().toISOString(),
          })}\n`,
        );
        history.push({
          role: "user",
          content: feedback,
        });
        toolsEnabled = false;
      }
    }
  }

  throw new Error("OLLAMA_AGENT_TURN_BUDGET_EXHAUSTED");
}

function canonicalToolArguments(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalToolArguments);
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, canonicalToolArguments(child)]),
  );
}

export function structuredAgentToolCallSignature(
  name: string,
  argumentsValue: unknown,
) {
  return `${name}:${JSON.stringify(
    canonicalToolArguments(argumentsValue),
  )}`;
}

function repeatedToolResult(result: unknown, callCount: number) {
  const notice = {
    repeatedCall: true,
    callCount,
    instruction:
      "This exact fixed-boundary call already returned the same result. Use it and do not repeat the call.",
  };
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return {
      ...(result as Record<string, unknown>),
      toolNotice: notice,
    };
  }
  return { result, toolNotice: notice };
}

export async function embedText(
  config: OllamaEmbeddingConfig,
  input: string,
  options: { operation?: string } = {},
): Promise<number[]> {
  const [embedding] = await embedTexts(config, [input], options);
  if (!embedding) throw new Error("OLLAMA_EMBEDDING_RESPONSE_EMPTY");
  return embedding;
}

export async function embedTexts(
  config: OllamaEmbeddingConfig,
  inputs: string[],
  options: { operation?: string } = {},
): Promise<number[][]> {
  if (inputs.length === 0) return [];
  return retryTransientModelOperation(
    async () => {
      const startedAt = Date.now();
      reportModelActivity({
        type: "call_start",
        operation: options.operation ?? unattributedModelOperation,
        endpoint: "embed",
        model: config.OLLAMA_EMBEDDING_MODEL,
      });
      const payload = await postOllamaJson<{
        embeddings?: number[][];
        prompt_eval_count?: unknown;
      }>(
        config,
        "/api/embed",
        {
          model: config.OLLAMA_EMBEDDING_MODEL,
          input: inputs,
          dimensions: config.OLLAMA_EMBEDDING_DIMENSIONS,
        },
        "OLLAMA_EMBEDDING",
        5 * 60_000,
      );
      const memoHit = modelResponseFromMemo(payload);
      reportModelUsage({
        operation: options.operation ?? unattributedModelOperation,
        endpoint: "embed",
        model: config.OLLAMA_EMBEDDING_MODEL,
        inputTokens: memoHit ? 0 : tokenCount(payload?.prompt_eval_count),
        outputTokens: 0,
        durationMs: Date.now() - startedAt,
        ...(memoHit ? { memoHit: true as const } : {}),
      });
      const embeddings = payload.embeddings;
      if (
        !Array.isArray(embeddings) ||
        embeddings.length !== inputs.length
      ) {
        throw new Error("OLLAMA_EMBEDDING_COUNT_MISMATCH");
      }
      if (
        embeddings.some(
          (embedding) =>
            !Array.isArray(embedding) ||
            embedding.length !==
            config.OLLAMA_EMBEDDING_DIMENSIONS,
        )
      ) {
        throw new Error("OLLAMA_EMBEDDING_DIMENSION_MISMATCH");
      }
      if (
        embeddings.some((embedding) =>
          embedding.some(
            (value) =>
              typeof value !== "number" || !Number.isFinite(value),
          ),
        )
      ) {
        throw new Error("OLLAMA_EMBEDDING_VALUE_INVALID");
      }
      // A degenerate all-zero vector is 1024 perfectly finite numbers, so the
      // finiteness check passes it — but it is not an embedding: pgvector
      // cosine distance returns NaN against it, and qwen3-embedding:8b has a
      // reproduced runner bug (both models resident) where one poisonous
      // input makes EVERY subsequent embedding all-zero until the model is
      // unloaded. Throwing here routes the historian probe into its
      // lexical-only degrade (isDegradableEmbeddingFailure matches EMBEDDING)
      // instead of hard-failing the chapter, and keeps zero vectors out of
      // the search index.
      if (
        embeddings.some((embedding) =>
          embedding.every((value) => value === 0),
        )
      ) {
        // The poison persists in the runner (every later embedding returns
        // zeros until the model unloads), so evict it best-effort before
        // throwing: the NEXT embed call reloads a fresh, healthy runner and
        // only the poisonous input itself pays the degrade. Deliberately not
        // retryable — retrying the same input re-poisons a fresh runner and
        // wastes a model reload.
        await auditedFetch(`${config.OLLAMA_BASE_URL}/api/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: config.OLLAMA_EMBEDDING_MODEL,
            input: [" "],
            keep_alive: 0,
          }),
          signal: AbortSignal.timeout(10_000),
        }).catch(() => undefined);
        throw new Error("OLLAMA_EMBEDDING_VALUE_DEGENERATE");
      }
      return embeddings;
    },
    { operation: options.operation ?? "embedding" },
  );
}
