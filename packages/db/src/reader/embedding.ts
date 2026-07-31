export const readerEmbeddingTask =
  "Given a reader lookup query, retrieve chapter-safe encyclopedia passages that answer the query";

export const readerEmbeddingContract = {
  purpose: "reader-search",
  documentPrompt: null,
  queryTask: readerEmbeddingTask,
  queryFormat: "Instruct: {task}\\nQuery: {query}",
} as const;

export function formatReaderEmbeddingQuery(query: string) {
  return `Instruct: ${readerEmbeddingTask}\nQuery: ${query.trim()}`;
}
