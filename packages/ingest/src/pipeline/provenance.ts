import {
  modelVersions,
  promptVersions,
  type Database,
  type ModelRole,
  type PromptRole,
} from "@lotm/db";
import { and, eq } from "drizzle-orm";
import { sha256, sha256Json } from "../lib/hash";

export async function ensureModelConfiguration(input: {
  db: Database;
  role: ModelRole;
  provider?: string;
  modelTag: string;
  configuration: Record<string, unknown>;
  dimensions?: number;
}) {
  const provider = input.provider ?? "ollama";
  const configurationHash = sha256Json(input.configuration);
  const where = and(
    eq(modelVersions.role, input.role),
    eq(modelVersions.provider, provider),
    eq(modelVersions.modelTag, input.modelTag),
    eq(modelVersions.configurationHash, configurationHash),
    input.dimensions === undefined
      ? undefined
      : eq(modelVersions.dimensions, input.dimensions),
  );
  const [known] = await input.db
    .select({ id: modelVersions.id })
    .from(modelVersions)
    .where(where)
    .limit(1);
  if (known) {
    return { id: known.id, configurationHash };
  }

  const [inserted] = await input.db
    .insert(modelVersions)
    .values({
      role: input.role,
      provider,
      modelTag: input.modelTag,
      dimensions: input.dimensions,
      configurationHash,
      configuration: input.configuration,
    })
    .onConflictDoNothing()
    .returning({ id: modelVersions.id });
  if (inserted) {
    return { id: inserted.id, configurationHash };
  }
  const [raced] = await input.db
    .select({ id: modelVersions.id })
    .from(modelVersions)
    .where(where)
    .limit(1);
  if (!raced) throw new Error("PROVENANCE_MODEL_REGISTRATION_FAILED");
  return { id: raced.id, configurationHash };
}

export async function ensureCurrentPrompt(input: {
  db: Database;
  role: PromptRole;
  template: string;
}) {
  const contentHash = sha256(input.template);
  const [prompt] = await input.db
    .insert(promptVersions)
    .values({
      role: input.role,
      version: "current",
      contentHash,
      template: input.template,
    })
    .onConflictDoUpdate({
      target: [promptVersions.role, promptVersions.version],
      set: {
        contentHash,
        template: input.template,
      },
    })
    .returning({ id: promptVersions.id });
  if (!prompt) throw new Error("PROVENANCE_PROMPT_REGISTRATION_FAILED");
  return { id: prompt.id, contentHash };
}
