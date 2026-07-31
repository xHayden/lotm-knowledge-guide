# Appendix C — Raw measured evidence

All figures below are Observed: extracted directly from `.data/logs/ingest.log`, `pnpm ingest:status`, `pnpm audit:usage`, and `config/model-pricing.json` during the review (read-only). Nothing here is extrapolated.

## Corpus cursors (`pnpm ingest:status`)
```json
{
  "parsedThroughChapter": 1430,
  "publishedThroughChapter": 4,
  "readerThroughChapter": 4,
  "targetChapter": 1430,
  "expectedChapters": 1430,
  "latestRun": {
    "chapter": 1394,
    "stage": "image",
    "state": "succeeded",
    "candidateCount": 3,
    "acceptedCount": 3,
    "diagnosticCode": null,
    "startedAt": "2026-07-31T03:00:15.057Z",
    "finishedAt": "2026-07-31T03:00:15.060Z"
  },
  "chapterRuns": [
    {
      "stage": "image",
      "state": "succeeded",
      "runs": 1
    }
  ]
}
```

## Whole-run token accounting (`model_usage_run`, priced at $0.20/M in, $1.20/M out)
```json
{
  "stage": "model_usage_run",
  "command": "complete",
  "calls": 1356,
  "inputTokens": 6526261,
  "outputTokens": 246440,
  "durationMs": 3501791,
  "operations": [
    {
      "operation": "entity_resolution",
      "calls": 258,
      "inputTokens": 3296046,
      "outputTokens": 28305,
      "durationMs": 712923
    },
    {
      "operation": "identity_review",
      "calls": 36,
      "inputTokens": 1721465,
      "outputTokens": 4243,
      "durationMs": 89562
    },
    {
      "operation": "component_review",
      "calls": 382,
      "inputTokens": 553780,
      "outputTokens": 61839,
      "durationMs": 976463
    },
    {
      "operation": "extract:relationships_details",
      "calls": 18,
      "inputTokens": 135092,
      "outputTokens": 33385,
      "durationMs": 210073
    },
    {
      "operation": "editorial:writer-attributed-units",
      "calls": 81,
      "inputTokens": 138350,
      "outputTokens": 14865,
      "durationMs": 242563
    },
    {
      "operation": "editorial:planner-summary-content",
      "calls": 81,
      "inputTokens": 132292,
      "outputTokens": 13287,
      "durationMs": 256309
    },
    {
      "operation": "extract:entities_recall",
      "calls": 14,
      "inputTokens": 105193,
      "outputTokens": 34176,
      "durationMs": 172025
    },
    {
      "operation": "extract:targeted_gleaning",
      "calls": 9,
      "inputTokens": 103774,
      "outputTokens": 6602,
      "durationMs": 54152
    },
    {
      "operation": "extract:claim_recall",
      "calls": 9,
      "inputTokens": 95005,
      "outputTokens": 9000,
      "durationMs": 105288
    },
    {
      "operation": "editorial:verifier-editorial-quality-summary-sentence",
      "calls": 174,
      "inputTokens": 79777,
      "outputTokens": 5051,
      "durationMs": 265993
    },
    {
      "operation": "historian_candidate_embedding",
      "calls": 259,
      "inputTokens": 68596,
      "outputTokens": 0,
      "durationMs": 124463
    },
    {
      "operation": "extract:entities_aliases",
      "calls": 12,
      "inputTokens": 45304,
      "outputTokens": 18766,
      "durationMs": 125158
    },
    {
      "operation": "extract:observations",
      "calls": 9,
      "inputTokens": 43832,
      "outputTokens": 16921,
      "durationMs": 137734
    },
    {
      "operation": "search_index_embedding",
      "calls": 14,
      "inputTokens": 7755,
      "outputTokens": 0,
      "durationMs": 29085
    }
  ],
  "at": "2026-07-31T03:00:13.960Z"
}
```

## Chapter 5 terminal failure trace (entity_resolution)
```json
{
  "stage": "entity_resolution_failed",
  "chapter": 5,
  "referentId": "c2:entity:recall:entity:father",
  "failureCode": "OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID"
}
```

The four rejected attempts (initial + 3 retries), each returning the out-of-set `candidate:42`:
```json
{"retryIndex":0,"failureCode":"OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID","content":"{\"decision\":\"existing\",\"candidateHandle\":\"candidate:42\",\"designationKind\":\"title\"}"}
{"retryIndex":1,"failureCode":"OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID","content":"{\"decision\":\"existing\",\"candidateHandle\":\"candidate:42\",\"designationKind\":\"provisional\"}"}
{"retryIndex":2,"failureCode":"OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID","content":"{\"decision\":\"existing\",\"candidateHandle\":\"candidate:42\",\"designationKind\":\"provisional\"}"}
{"retryIndex":3,"failureCode":"OLLAMA_STRUCTURED_SCHEMA_INVALID:ENTITY_RESOLUTION_DECISION_INVALID","content":"{\"decision\":\"existing\",\"candidateHandle\":\"candidate:42\",\"designationKind\":\"provisional\"}"}
```

## Editorial snapshot failures (ch2/ch3), diagnostic codes only
```
ch2 entity=365a16cd-25ea-4e7b-8660-4b36ea146792  SNAPSHOT_ARTICLE:SNAPSHOT_EDITORIAL_QUALITY_FAILED:DEFINITION_NOT_FIRST:DEFINITION_NOT_FIRST
ch2 entity=44747283-e20f-4064-8105-e23be03c61be  SNAPSHOT_ARTICLE:SNAPSHOT_CURRENT_CLAIMS_MISSING
ch3 entity=76c43535-244d-4ae5-b258-677dd7a71753  SNAPSHOT_ARTICLE:SNAPSHOT_EDITORIAL_QUALITY_FAILED:SPARSE_CONTEXT_OMITTED:SPARSE_CONTEXT_OMITTED
ch3 entity=0dc214c3-d781-47b3-9059-3fb14347ae27  SNAPSHOT_ARTICLE:SNAPSHOT_CURRENT_CLAIMS_MISSING
```

## Pricing config (`config/model-pricing.json`)
```json
{
  "note": "Fallback USD prices per million tokens for maintenance cost estimates. Models served by the Vercel AI Gateway are refreshed from its live catalog when an API key is configured; entries here cover local models and offline fallback. Local Ollama models cost nothing per token.",
  "models": {
    "openai/gpt-5.6-luna": { "input": 0.2, "output": 1.2 },
    "gemma4:26b-mlx": { "input": 0, "output": 0 },
    "qwen3-embedding:8b": { "input": 0, "output": 0 }
  }
}
```
