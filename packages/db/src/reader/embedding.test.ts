import { describe, expect, it } from "vitest";
import {
  formatReaderEmbeddingQuery,
  readerEmbeddingTask,
} from "./embedding";

describe("reader embedding contract", () => {
  it("uses Qwen's instructed query format", () => {
    expect(formatReaderEmbeddingQuery("  older brother  ")).toBe(
      `Instruct: ${readerEmbeddingTask}\nQuery: older brother`,
    );
  });
});
