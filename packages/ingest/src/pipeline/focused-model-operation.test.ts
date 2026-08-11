import { describe, expect, it } from "vitest";
import { focusedModelGenerationContract } from "./focused-model-operation";

describe("focused scalar generation contract", () => {
  it("disables runaway local thinking without changing Gateway reasoning", () => {
    expect(focusedModelGenerationContract("ollama")).toEqual({
      think: false,
      numPredict: 8_192,
      maxRepairs: 1,
      maxRetries: 0,
    });
    expect(focusedModelGenerationContract("vercel-ai-gateway")).toEqual({
      think: "high",
      numPredict: 8_192,
      maxRepairs: 1,
      maxRetries: 0,
    });
  });
});
