#!/usr/bin/env node
// Read-only spend ledger over the private model-audit decision trail.
//
// For every recorded session it reports when it ran, at which commit, which
// commands and chapters it covered, and per model: requests, failures, tokens
// and the cost the provider reported (Vercel AI Gateway `usage.cost`). It reads
// only usage/accounting fields and never prints request or response content,
// so its output is safe to keep beside (not inside) the private archive.
//
// Usage:
//   node scripts/model-spend-ledger.mjs [--audit-root .data/model-audit]
//        [--out DIR]   # writes ledger.json, ledger.csv, ledger.md
//
// A response the model-call memo served from an earlier session made no model
// call: it is counted as `memoServedResponses`, never as spend or tokens.
//
// Limits: sessions recorded before the decision trail existed (before
// September 2026) and Jev audit batteries under .data/jev-audit are not in this
// trail; their spend is documented in docs/jev-audit-findings-2026-09-19.md.
import fs from "node:fs";
import path from "node:path";
import { openTrailStore } from "../packages/llm/src/trail-store.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};
const root = path.resolve(option("--audit-root", ".data/model-audit"));
const out = option("--out", null);
// Loose and sealed (packed) sessions alike: the trail accessor is the only reader.
const store = openTrailStore(root);
const blob = (hash) => {
  const bytes = store.readBlob(hash);
  if (!bytes) throw new Error("TRAIL_BLOB_UNAVAILABLE");
  return bytes;
};

const sessions = [];
for (const id of store.listSessions()) {
  let meta;
  try {
    meta = JSON.parse(store.readSessionManifest(id).toString("utf8"));
  } catch {
    continue;
  }
  const stored = store.readSessionRecords(id);
  const commands = new Set();
  const chapters = new Set();
  const endpoints = new Map(); // request id -> endpoint host
  const memoServed = new Set(); // request ids answered by the model-call memo
  let memoServedResponses = 0;
  const models = {};
  let first = null;
  let last = null;
  let requestFailures = 0;
  let operationFailures = 0;
  const records = [];
  for (const { bytes } of stored) {
    try {
      records.push(JSON.parse(bytes.toString("utf8")));
    } catch {
      // A truncated record is an unfinished write; it is counted nowhere.
    }
  }
  for (const record of records) {
    if (record.context?.command) commands.add(record.context.command);
    if (Number.isInteger(record.context?.chapter)) chapters.add(record.context.chapter);
    if (record.at) {
      if (!first || record.at < first) first = record.at;
      if (!last || record.at > last) last = record.at;
    }
    if (record.type === "request_failed") requestFailures += 1;
    if (record.type === "operation_failed") operationFailures += 1;
    if (record.type === "request") {
      try {
        const request = JSON.parse(blob(record.payload.hash));
        if (request.memo?.served === true) memoServed.add(record.id);
        endpoints.set(record.id, new URL(request.endpoint).host);
      } catch {
        // Unknown endpoint stays unattributed.
      }
    }
  }
  for (const record of records) {
    if (record.type !== "response") continue;
    let response;
    try {
      response = JSON.parse(blob(record.payload.hash));
    } catch {
      continue;
    }
    if (!response.raw?.hash) continue;
    if (memoServed.has(response.requestId)) {
      memoServedResponses += 1;
      continue;
    }
    const text = blob(response.raw.hash).toString("utf8");
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Streaming bodies: SSE (Gateway) or NDJSON (Ollama). Keep the last
      // chunk that carries usage/eval counts.
      for (const line of text.split("\n")) {
        const json = line.startsWith("data: ") ? line.slice(6) : line;
        if (!json.trim() || json.includes("[DONE]")) continue;
        try {
          const chunk = JSON.parse(json);
          if (chunk.usage || chunk.prompt_eval_count !== undefined) body = chunk;
        } catch {
          // Not JSON; skip.
        }
      }
    }
    if (!body) continue;
    const host = endpoints.get(response.requestId) ?? endpoints.get(record.parentId) ?? "unknown";
    const gateway = body.providerMetadata?.gateway ?? body.provider_metadata?.gateway ?? null;
    // Evaluation-model (Jev) bodies carry no top-level `model`; the routed
    // model id lives in the Gateway routing metadata. Error bodies have
    // neither and are counted as failed responses for their endpoint.
    const model = body.model ?? gateway?.routing?.originalModelId
      ?? (body.error ? "error" : "unknown");
    const key = `${model}@${host}`;
    const row = (models[key] ??= {
      model,
      host,
      responses: 0,
      httpErrors: 0,
      promptTokens: 0,
      cachedPromptTokens: 0,
      completionTokens: 0,
      reportedCostUsd: 0,
      marketCostUsd: 0,
      responsesWithCost: 0,
    });
    row.responses += 1;
    if (response.status && response.status >= 400) row.httpErrors += 1;
    if (body.usage) {
      row.promptTokens += body.usage.prompt_tokens ?? body.usage.inputTokens ?? body.usage.input_tokens ?? 0;
      row.completionTokens += body.usage.completion_tokens ?? body.usage.outputTokens ?? body.usage.output_tokens ?? 0;
      row.cachedPromptTokens += body.usage.prompt_tokens_details?.cached_tokens ?? 0;
    } else {
      row.promptTokens += body.prompt_eval_count ?? 0;
      row.completionTokens += body.eval_count ?? 0;
    }
    // Charged cost: OpenAI-compatible `usage.cost`, else Gateway metadata.
    // Market cost: the list price the Gateway reports alongside it, which is
    // what the same call costs once promotional pricing ends.
    const charged = body.usage?.cost ?? gateway?.cost;
    const market = body.usage?.market_cost ?? body.usage?.marketCost ?? gateway?.marketCost ?? charged;
    if (charged !== undefined) {
      row.reportedCostUsd += Number(charged);
      row.responsesWithCost += 1;
    }
    if (market !== undefined) row.marketCostUsd += Number(market);
  }
  const sortedChapters = [...chapters].sort((a, b) => a - b);
  const costUsd = Object.values(models).reduce((sum, row) => sum + row.reportedCostUsd, 0);
  const marketUsd = Object.values(models).reduce((sum, row) => sum + row.marketCostUsd, 0);
  sessions.push({
    sessionId: id,
    startedAt: meta.startedAt ?? first,
    lastRecordAt: last,
    revision: meta.code?.revision ?? null,
    commands: [...commands].sort(),
    chapters: sortedChapters.length
      ? `${sortedChapters[0]}-${sortedChapters[sortedChapters.length - 1]}`
      : "",
    records: records.length,
    requestFailures,
    operationFailures,
    memoServedResponses,
    paid: Object.values(models).some((row) => row.host !== "127.0.0.1:11434" && row.host !== "localhost:11434" && row.responses > 0),
    reportedCostUsd: Number(costUsd.toFixed(6)),
    marketCostUsd: Number(marketUsd.toFixed(6)),
    models: Object.values(models),
  });
}
sessions.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));

const totals = { sessions: sessions.length, paidSessions: 0, reportedCostUsd: 0, marketCostUsd: 0, memoServedResponses: 0, byModel: {} };
for (const session of sessions) {
  if (session.paid) totals.paidSessions += 1;
  totals.memoServedResponses += session.memoServedResponses;
  totals.reportedCostUsd += session.reportedCostUsd;
  totals.marketCostUsd += session.marketCostUsd;
  for (const row of session.models) {
    const total = (totals.byModel[`${row.model}@${row.host}`] ??= {
      responses: 0, httpErrors: 0, promptTokens: 0, cachedPromptTokens: 0, completionTokens: 0,
      reportedCostUsd: 0, marketCostUsd: 0,
    });
    total.httpErrors += row.httpErrors;
    total.marketCostUsd += row.marketCostUsd;
    total.responses += row.responses;
    total.promptTokens += row.promptTokens;
    total.cachedPromptTokens += row.cachedPromptTokens;
    total.completionTokens += row.completionTokens;
    total.reportedCostUsd += row.reportedCostUsd;
  }
}
totals.reportedCostUsd = Number(totals.reportedCostUsd.toFixed(4));
totals.marketCostUsd = Number(totals.marketCostUsd.toFixed(4));

const csv = [
  "sessionId,startedAt,revision,commands,chapters,model,host,responses,httpErrors,promptTokens,cachedPromptTokens,completionTokens,reportedCostUsd,marketCostUsd,requestFailures,operationFailures",
];
for (const session of sessions) {
  for (const row of session.models) {
    csv.push([
      session.sessionId, session.startedAt, session.revision?.slice(0, 7) ?? "",
      `"${session.commands.join(" ")}"`, session.chapters, row.model, row.host,
      row.responses, row.httpErrors, row.promptTokens, row.cachedPromptTokens, row.completionTokens,
      row.reportedCostUsd.toFixed(6), row.marketCostUsd.toFixed(6), session.requestFailures,
      session.operationFailures,
    ].join(","));
  }
}

const md = [
  "# Model spend ledger",
  "",
  `Generated ${new Date().toISOString()} from ${root} by scripts/model-spend-ledger.mjs.`,
  "Charged = what the provider billed (`usage.cost` or Gateway `cost`). Market = the list price the Gateway",
  "reported for the same call; it is what the work costs once promotions end. Local Ollama calls report none.",
  "",
  `Sessions: ${totals.sessions} (paid: ${totals.paidSessions}). Charged: $${totals.reportedCostUsd}. Market: $${totals.marketCostUsd}. Memo-served responses (no model call, excluded): ${totals.memoServedResponses}.`,
  "",
  "| Model @ host | Responses | HTTP errors | Prompt tokens | Cached | Completion | Charged | Market |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ...Object.entries(totals.byModel)
    .sort((a, b) => b[1].marketCostUsd - a[1].marketCostUsd)
    .map(([key, row]) => `| ${key} | ${row.responses} | ${row.httpErrors} | ${row.promptTokens} | ${row.cachedPromptTokens} | ${row.completionTokens} | $${row.reportedCostUsd.toFixed(4)} | $${row.marketCostUsd.toFixed(4)} |`),
  "",
  "## Paid sessions",
  "",
  "| Started | Session | Commit | Commands | Chapters | Responses | Charged | Market |",
  "| --- | --- | --- | --- | --- | ---: | ---: | ---: |",
  ...sessions
    .filter((session) => session.paid)
    .map((session) => `| ${session.startedAt} | ${session.sessionId.slice(0, 8)} | ${session.revision?.slice(0, 7) ?? ""} | ${session.commands.join(" ")} | ${session.chapters} | ${session.models.reduce((n, row) => n + row.responses, 0)} | $${session.reportedCostUsd.toFixed(4)} | $${session.marketCostUsd.toFixed(4)} |`),
  "",
];

if (out) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "ledger.json"), JSON.stringify({ totals, sessions }, null, 2));
  fs.writeFileSync(path.join(out, "ledger.csv"), csv.join("\n") + "\n");
  fs.writeFileSync(path.join(out, "ledger.md"), md.join("\n"));
}
console.log(md.slice(0, 8 + Object.keys(totals.byModel).length).join("\n"));
