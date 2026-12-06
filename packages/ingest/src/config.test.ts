import { describe, expect, it } from "vitest";
import { parseIngestionConfig, REMOVED_FLAGS } from "./config";
import { identityHeadingCollisionReviewEnabled } from "./pipeline/identity-heading-collision";

const requiredEnvironment = {
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
};

describe("ingestion chat provider configuration", () => {
  it("accepts the identity referent-scope prompt rollback flag only as 0 or 1", () => {
    expect(parseIngestionConfig(requiredEnvironment).IDENTITY_REVIEW_REFERENT_SCOPE).toBeUndefined();
    expect(parseIngestionConfig({ ...requiredEnvironment, IDENTITY_REVIEW_REFERENT_SCOPE: "0" }).IDENTITY_REVIEW_REFERENT_SCOPE).toBe("0");
    expect(parseIngestionConfig({ ...requiredEnvironment, IDENTITY_REVIEW_REFERENT_SCOPE: "1" }).IDENTITY_REVIEW_REFERENT_SCOPE).toBe("1");
    expect(() => parseIngestionConfig({ ...requiredEnvironment, IDENTITY_REVIEW_REFERENT_SCOPE: "disabled" })).toThrow();
  });

  it("accepts the optional kind-review meaning rollback flag only as 0 or 1", () => {
    expect(parseIngestionConfig(requiredEnvironment).COMPONENT_KIND_ACCEPTED_MEANING).toBeUndefined();
    expect(parseIngestionConfig({ ...requiredEnvironment, COMPONENT_KIND_ACCEPTED_MEANING: "0" }).COMPONENT_KIND_ACCEPTED_MEANING).toBe("0");
    expect(parseIngestionConfig({ ...requiredEnvironment, COMPONENT_KIND_ACCEPTED_MEANING: "1" }).COMPONENT_KIND_ACCEPTED_MEANING).toBe("1");
    expect(() => parseIngestionConfig({ ...requiredEnvironment, COMPONENT_KIND_ACCEPTED_MEANING: "disabled" })).toThrow();
  });

  it("accepts the identity reconsideration rollback flag only as 0 or 1", () => {
    expect(parseIngestionConfig(requiredEnvironment).IDENTITY_REVIEW_RECONSIDERATION).toBeUndefined();
    expect(parseIngestionConfig({ ...requiredEnvironment, IDENTITY_REVIEW_RECONSIDERATION: "0" }).IDENTITY_REVIEW_RECONSIDERATION).toBe("0");
    expect(parseIngestionConfig({ ...requiredEnvironment, IDENTITY_REVIEW_RECONSIDERATION: "1" }).IDENTITY_REVIEW_RECONSIDERATION).toBe("1");
    expect(() => parseIngestionConfig({ ...requiredEnvironment, IDENTITY_REVIEW_RECONSIDERATION: "disabled" })).toThrow();
  });

  it("runs the heading-collision review by default only where the kind review is off", () => {
    const kindOff = { ...requiredEnvironment, COMPONENT_KIND_REVIEW: "0" };
    expect(identityHeadingCollisionReviewEnabled(parseIngestionConfig(kindOff))).toBe(true);
    expect(identityHeadingCollisionReviewEnabled(parseIngestionConfig({ ...kindOff, IDENTITY_HEADING_COLLISION_REVIEW: "1" }))).toBe(true);
    expect(identityHeadingCollisionReviewEnabled(parseIngestionConfig({ ...kindOff, IDENTITY_HEADING_COLLISION_REVIEW: "0" }))).toBe(false);
    expect(identityHeadingCollisionReviewEnabled(parseIngestionConfig(requiredEnvironment))).toBe(false);
    expect(() => parseIngestionConfig({ ...requiredEnvironment, IDENTITY_HEADING_COLLISION_REVIEW: "1" }))
      .toThrow(/IDENTITY_HEADING_COLLISION_REQUIRES_KIND_REVIEW_OFF/);
  });

  it("refuses a removed experiment's flag unless it is unset or 0, naming its record", () => {
    for (const [name, record] of Object.entries(REMOVED_FLAGS)) {
      const parsed = parseIngestionConfig({ ...requiredEnvironment, COMPONENT_KIND_REVIEW: "0", [name]: "0" });
      expect(name in parsed).toBe(false); // the off arm is what remains; nothing is carried
      for (const value of ["1", "", "true", "off"]) {
        expect(() => parseIngestionConfig({ ...requiredEnvironment, [name]: value }))
          .toThrow(`REMOVED_FLAG: ${name} was removed and has no effect; unset it or set it to "0". Record: ${record}.`);
      }
    }
    expect(Object.keys(REMOVED_FLAGS).sort()).toEqual(["COMPONENT_REVIEW_EDGE_GROUPS", "COMPONENT_REVIEW_SINGLE_CALL", "IDENTITY_MEANING_REFERENCE_REVIEW"]);
    expect(REMOVED_FLAGS.COMPONENT_REVIEW_EDGE_GROUPS).toMatch(/project-history\.md.*queue 7/);
    expect(REMOVED_FLAGS.COMPONENT_REVIEW_SINGLE_CALL).toMatch(/project-history\.md.*prefix agent/);
    expect(REMOVED_FLAGS.IDENTITY_MEANING_REFERENCE_REVIEW).toMatch(/project-history\.md.*meaning-reference review/);
  });

  it("retains explicit rollback for self-relationship observation routing", () => {
    expect(parseIngestionConfig(requiredEnvironment).SELF_RELATIONSHIP_AS_OBSERVATION).toBeUndefined();
    expect(parseIngestionConfig({ ...requiredEnvironment, SELF_RELATIONSHIP_AS_OBSERVATION: "0" }).SELF_RELATIONSHIP_AS_OBSERVATION).toBe("0");
    expect(() => parseIngestionConfig({ ...requiredEnvironment, SELF_RELATIONSHIP_AS_OBSERVATION: "drop" })).toThrow();
  });

  it("keeps local Ollama as the keyless default", () => {
    const config = parseIngestionConfig(requiredEnvironment);

    expect(config.LLM_CHAT_PROVIDER).toBeUndefined();
    expect(config.AI_GATEWAY_API_KEY).toBeUndefined();
    expect(config.OLLAMA_EXTRACTION_MODEL).toBe("gemma4:31b-mlx");
    expect(config.OLLAMA_VISION_MODEL).toBe("gemma4:26b-mlx");
    expect(config.OLLAMA_EMBEDDING_MODEL).toBe("qwen3-embedding:8b");
  });

  it("allows the old local text model for exact rollback replays", () => {
    const config = parseIngestionConfig({
      ...requiredEnvironment,
      OLLAMA_EXTRACTION_MODEL: "gemma4:26b-mlx",
    });
    expect(config.OLLAMA_EXTRACTION_MODEL).toBe("gemma4:26b-mlx");
    expect(config.OLLAMA_VISION_MODEL).toBe("gemma4:26b-mlx");
  });

  it("requires a nonempty Gateway key when Gateway is selected", () => {
    expect(() =>
      parseIngestionConfig({
        ...requiredEnvironment,
        LLM_CHAT_PROVIDER: "vercel-ai-gateway",
      }),
    ).toThrow(/AI_GATEWAY_API_KEY is required/u);

    expect(() =>
      parseIngestionConfig({
        ...requiredEnvironment,
        LLM_CHAT_PROVIDER: "vercel-ai-gateway",
        AI_GATEWAY_API_KEY: "   ",
      }),
    ).toThrow();
  });

  it("accepts an explicit Gateway model and reasoning effort", () => {
    const config = parseIngestionConfig({
      ...requiredEnvironment,
      LLM_CHAT_PROVIDER: "vercel-ai-gateway",
      AI_GATEWAY_API_KEY: "test-gateway-key",
      AI_GATEWAY_MODEL: "openai/gpt-5.6-luna",
      AI_GATEWAY_REASONING_EFFORT: "max",
    });

    expect(config).toMatchObject({
      LLM_CHAT_PROVIDER: "vercel-ai-gateway",
      AI_GATEWAY_API_KEY: "test-gateway-key",
      AI_GATEWAY_MODEL: "openai/gpt-5.6-luna",
      AI_GATEWAY_REASONING_EFFORT: "max",
    });
  });
});
