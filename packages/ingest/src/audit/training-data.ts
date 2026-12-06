import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { auditHash } from "@lotm/llm/audit";
import { verifyAuditBundle } from "@lotm/llm/audit-bundle";
import { openTrailStore } from "@lotm/llm/trail-store";

const blob = z.object({ hash: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().nonnegative() });
const recordSchema = z.object({ id: z.string(), parentId: z.string().nullable(), type: z.string(),
  context: z.record(z.string(), z.unknown()), payload: blob });
const object = z.record(z.string(), z.unknown());
const assistantMessageSchema = z.object({ role: z.string(), content: z.string().nullable().optional(),
  tool_calls: z.array(z.unknown()).optional(), thinking: z.string().optional() }).passthrough();
const responseSchema = z.object({ message: assistantMessageSchema.optional(),
  prompt_eval_count: z.number().optional(), eval_count: z.number().optional(), done_reason: z.string().optional() });
const chatCompletionsSchema = z.object({ choices: z.array(z.object({ message: assistantMessageSchema,
  finish_reason: z.string().nullable().optional() })).length(1),
  usage: z.object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() }).optional() });
const requestSchema = z.object({ model: z.string().optional(), messages: z.array(z.unknown()).optional(),
  tools: z.unknown().optional(), format: z.unknown().optional(), response_format: z.unknown().optional(),
  tool_choice: z.unknown().optional(), parallel_tool_calls: z.unknown().optional() });
type TrailRecord = z.infer<typeof recordSchema> & { value: Record<string, unknown> };
type TrainingCandidate = ReturnType<typeof inspectTrainingResponse> & {
  requestId: string; sessionId: string | undefined; context: Record<string, unknown>;
  bodyHash: unknown; stateHash: string | null; requestBytes: number; model: string | null;
  operation: string; operationId: string | null; operationOutcome: string;
  operations: Array<{ id: string; name: string; outcome: string }>; responseHash: string | null;
  semanticReview: "unreviewed"; trainingEligibility: "not_approved"; split: "unassigned";
};

/** Mechanical triage only. Neither parseability nor pipeline acceptance is a gold label. */
export function inspectTrainingResponse(raw: string | undefined, status: number | undefined, complete: boolean) {
  if (!complete || raw === undefined) return { representation: "incomplete", reasons: ["response_incomplete"] };
  if (status === undefined || status < 200 || status >= 300) return { representation: "http_error", reasons: ["http_not_successful"] };
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { representation: "non_json_transport", reasons: ["unsupported_or_malformed_transport"] }; }
  const ollama = responseSchema.safeParse(value);
  const chat = chatCompletionsSchema.safeParse(value);
  const response = ollama.success && ollama.data.message?.role === "assistant"
    ? { transport: "ollama", message: ollama.data.message, inputTokens: ollama.data.prompt_eval_count,
      outputTokens: ollama.data.eval_count, doneReason: ollama.data.done_reason }
    : chat.success && chat.data.choices[0]!.message.role === "assistant"
      ? { transport: "chat_completions", message: chat.data.choices[0]!.message,
        inputTokens: chat.data.usage?.prompt_tokens, outputTokens: chat.data.usage?.completion_tokens,
        doneReason: chat.data.choices[0]!.finish_reason }
      : null;
  if (!response) return { representation: "unsupported_transport", reasons: ["no_supported_assistant_message"] };
  const message = response.message;
  const reasons = response.doneReason === "length" ? ["output_budget_exhausted"] : [];
  const representation = message.tool_calls?.length ? "tool_calls" : message.content?.trim() ? "text" : "empty";
  if (representation === "empty") reasons.push("empty_assistant_response");
  return { representation, reasons, transport: response.transport, inputTokens: response.inputTokens ?? null, outputTokens: response.outputTokens ?? null,
    // Provider metadata and auxiliary reasoning are not portable assistant targets.
    // The complete raw response remains available under the candidate's responseHash.
    doneReason: response.doneReason ?? null, assistantHash: auditHash(JSON.stringify({ role: message.role, content: message.content, tool_calls: withoutCallIds(message.tool_calls) })),
    hasThinking: Boolean(message.thinking || message.reasoning || message.reasoning_details), toolCallCount: message.tool_calls?.length ?? 0 };
}

// Ollama and the Gateway mint a random id for every tool call (Ollama: `call_`
// plus 8 characters). It is server metadata, not model output, so two equal
// answers must hash equal. All other call fields are kept.
function withoutCallIds(calls: unknown[] | undefined) {
  return calls?.map((call) => {
    if (call === null || typeof call !== "object" || Array.isArray(call)) return call;
    const { id: _id, ...rest } = call as Record<string, unknown>;
    return rest;
  });
}

export function trainingStateHash(body: string) {
  const request = requestSchema.safeParse(JSON.parse(body));
  if (!request.success || !request.data.messages) return null;
  // Ordered task payload values, without model/sampling metadata. No lexical cleanup.
  // This is not equivalence across provider templates or context truncation.
  return auditHash(JSON.stringify({ messages: request.data.messages, tools: request.data.tools, format: request.data.format,
    response_format: request.data.response_format, tool_choice: request.data.tool_choice, parallel_tool_calls: request.data.parallel_tool_calls }));
}

export async function auditTrainingData(directory: string) {
  const verification = await verifyAuditBundle(directory);
  if (verification.integrity !== "verified") throw new Error("TRAINING_AUDIT_CORRUPT_BUNDLE");
  const manifest = z.object({ records: z.array(z.object({ sessionId: z.string(), content: blob })) })
    .parse(JSON.parse(await readFile(join(directory, "manifest.json"), "utf8")));
  const store = openTrailStore(directory);
  const read = async (reference: z.infer<typeof blob>) => {
    const bytes = store.readBlob(reference.hash);
    if (!bytes || bytes.length !== reference.bytes || auditHash(bytes) !== reference.hash) throw new Error("TRAINING_AUDIT_CORRUPT_BLOB");
    return bytes.toString("utf8");
  };
  const records = new Map<string, TrailRecord>();
  const sessions = new Map<string, string>();
  for (const entry of manifest.records) {
    const record = recordSchema.parse(JSON.parse(await read(entry.content)));
    const value = object.parse(JSON.parse(await read(record.payload)));
    records.set(record.id, { ...record, value }); sessions.set(record.id, entry.sessionId);
  }
  const responses = new Map<string, TrailRecord>();
  const outcomes = new Map<string, string>();
  for (const record of records.values()) {
    if (record.type === "response" && typeof record.value.requestId === "string") responses.set(record.value.requestId, record);
    if (record.parentId && ["operation_succeeded", "operation_failed"].includes(record.type)) outcomes.set(record.parentId, record.type);
  }
  const candidates: TrainingCandidate[] = [];
  let memoServedRequests = 0;
  for (const verified of verification.requests) {
    const record = records.get(verified.id)!;
    // A memo-served response copies an earlier session's sample; it is not a new one.
    if (object.safeParse(record.value.memo).data?.served === true) {
      memoServedRequests += 1;
      continue;
    }
    const body = record.value.body;
    if (!verified.exactBody || typeof body !== "string") continue;
    let request: z.infer<typeof requestSchema>;
    try { request = requestSchema.parse(JSON.parse(body)); } catch { continue; }
    // Embeddings and non-chat transports are inventory gaps, not invented assistant samples.
    if (!request.messages) continue;
    let ancestor = record.parentId;
    const visited = new Set<string>();
    const operations: Array<{ id: string; name: string; outcome: string }> = [];
    while (ancestor && !visited.has(ancestor)) {
      visited.add(ancestor);
      const parent = records.get(ancestor);
      if (!parent) break;
      if (parent.type === "operation_start" && typeof parent.value.operation === "string") {
        operations.push({ id: parent.id, name: parent.value.operation, outcome: outcomes.get(parent.id) ?? "unfinished" });
      }
      ancestor = parent.parentId;
    }
    const operation = operations.find(item => item.name !== "artifact_cache") ?? operations[0];
    const response = responses.get(record.id);
    const reference = blob.safeParse(response?.value.raw);
    const raw = reference.success ? await read(reference.data) : undefined;
    const triage = inspectTrainingResponse(raw, typeof response?.value.status === "number" ? response.value.status : undefined, response?.value.complete === true);
    candidates.push({ requestId: record.id, sessionId: sessions.get(record.id), context: record.context,
      bodyHash: record.value.bodyHash, stateHash: trainingStateHash(body), requestBytes: Buffer.byteLength(body),
      model: request.model ?? null, operation: operation?.name ?? "unknown", operationId: operation?.id ?? null,
      operationOutcome: operation?.outcome ?? "unknown", operations, responseHash: reference.success ? reference.data.hash : null,
      ...triage, semanticReview: "unreviewed", trainingEligibility: "not_approved", split: "unassigned" });
  }
  const counts = (key: "operation" | "representation" | "operationOutcome") => Object.fromEntries(
    [...new Set(candidates.map(c => c[key]))].sort().map(value => [value, candidates.filter(c => c[key] === value).length]));
  return { format: "lotm-training-inventory-v1", verification: { ...verification, requests: undefined },
    summary: { transportRequests: verification.requests.length, memoServedRequests, chatCandidates: candidates.length,
      uniqueStates: new Set(candidates.map(c => c.stateHash)).size,
      uniqueAssistantMessages: new Set(candidates.flatMap(c => c.assistantHash ? [c.assistantHash] : [])).size,
      mechanicallyFlagged: candidates.filter(c => c.reasons.length).length,
      approvedTrainingExamples: 0, byOperation: counts("operation"), byRepresentation: counts("representation"), byOperationOutcome: counts("operationOutcome") },
    limitations: ["Pipeline success and parseable output are not semantic correctness or training approval.",
      "No tool arguments were validated or executed; native tool presence does not establish protocol acceptance.",
      "Chapter metadata is lineage, not an independent source-boundary verification.",
      "State hashes group exact repeated inputs, not paraphrases, shared entities, or all leakage risks.",
      "Payload grouping does not establish equal effective inputs across runtime templates or context limits; original wire hashes remain separate.",
      "No train/test split is assigned. Keep related trajectories, repairs, and counterfactuals together.",
      "Non-chat requests are excluded; unsupported chat response representations remain flagged, and bundle coverage gaps stay explicit.",
      "Responses the model-call memo served are excluded; the original sample is in the session that generated it."], candidates };
}
