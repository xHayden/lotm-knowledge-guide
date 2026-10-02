/** Opt-in, no-send comparison-owner control preparation. Never calls a model. */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "../pipeline/historian";
import type { ResolutionReviewAssignment } from "../pipeline/identity-resolution";
import { buildChapterAssignmentReviewItems, buildDraftChapterAssignmentDecisions } from "../pipeline/identity-review";
import { reviewIdentityComparisons } from "../pipeline/identity-review-comparisons";

type Wire = { schema: unknown; messages: unknown; tools: unknown };
type Capture = { arm: "old" | "scope"; caseId: string; repeat: number;
  wire: Wire; wireHash: string; inspectedCandidate: unknown;
  fixtureResponse: unknown; ownerDecisions: unknown; acceptedComparisons: unknown };
const seam = vi.hoisted(() => ({
  handler: null as null | ((schema: any, messages: any, tools: any, execute: any, options: any) => Promise<any>),
}));
vi.mock("../pipeline/ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../pipeline/ollama")>();
  return { ...actual, structuredAgentChat: async (_config: unknown, schema: any, messages: any,
    tools: any, execute: any, options: any) => {
    if (!seam.handler) throw Error("REFERENT_SCOPE_NO_SEND_HANDLER_MISSING");
    return seam.handler(schema, messages, tools, execute, options);
  } };
});

const workspace = fileURLToPath(new URL("../../../../", import.meta.url));
const output = resolve(workspace, ".data/identity-referent-scope-20261002/synthetic-no-send-v1");
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const cases = [
  { id: "rank_modifier", first: "Mara prepared the clinic for winter.", firstText: "Mara",
    firstKind: "person", second: '"I am Mara, a Level 4 healer," she told the villagers.',
    secondText: "Level 4", secondQuote: "Level 4 healer", secondKind: "sequence",
    relationship: "different_objects", expected: "new", designationKind: "name",
    currentMeaning: "The Level 4 rank held by a healer." },
  { id: "direct_title_address", first: "Mara prepared the clinic for winter.", firstText: "Mara",
    firstKind: "person", second: "The villagers addressed Mara as Healer during the ceremony.",
    secondText: "Healer", secondQuote: "Healer", secondKind: "person",
    relationship: "same_object", expected: "existing", designationKind: "title",
    currentMeaning: "Mara, addressed by a title." },
  { id: "adopted_codename", first: "Mara prepared the clinic for winter.", firstText: "Mara",
    firstKind: "person", second: 'Mara said, "Use North Star as my code name."',
    secondText: "North Star", secondQuote: "North Star", secondKind: "person",
    relationship: "same_object", expected: "existing", designationKind: "alias",
    currentMeaning: "Mara, adopting a code name." },
  { id: "drink_vs_recipe", first: "Mara drank ember tea at dawn.", firstText: "ember tea",
    firstKind: "item", second: "At dusk, Mara asked for the recipe for ember tea.",
    secondText: "the recipe for ember tea", secondQuote: "the recipe for ember tea", secondKind: "recipe",
    relationship: "different_objects", expected: "new", designationKind: "provisional",
    currentMeaning: "The recipe for preparing ember tea." },
] as const;

function specimen(spec: typeof cases[number]) {
  const blocks: SourceBlock[] = [spec.first, spec.second].map((text, index) => ({
    id: `b${index}`, order: index, kind: "paragraph", text,
    startCodePoint: index * 100, endCodePoint: index * 100 + [...text].length,
  }));
  const assignments = ([
    { text: spec.firstText, quote: spec.firstText, kind: spec.firstKind, decision: "new" },
    { text: spec.secondText, quote: spec.secondQuote, kind: spec.secondKind, decision: "unresolved" },
  ] as const).map((entry, index): ResolutionReviewAssignment => ({
    entity: { candidateId: `e${index}`, ref: `new:${index}`, preferredName: entry.text,
      kind: entry.kind, nameKind: index === 0 ? "name" : "provisional",
      blockId: `b${index}`, evidenceQuote: entry.quote },
    context: blocks[index]!.text, priorCandidateSetId: `set:${index}`, priorCandidates: [],
    initialDecision: { referentId: `e${index}`, decision: entry.decision,
      candidateHandle: null, designationKind: index === 0 ? "name" : "provisional" },
    initialTarget: null, initialPriorReference: null,
  }));
  const items = buildChapterAssignmentReviewItems(assignments, blocks);
  return { items, blocks, draftDecisions: buildDraftChapterAssignmentDecisions(items) };
}

const audit = process.env.IDENTITY_REFERENT_SCOPE_AUDIT === "prepare";
describe.skipIf(!audit)("no-send synthetic referent-scope comparison owner", () => {
  it("prepares both prompt arms with three independent owner runs per control", async () => {
    const captures: Capture[] = [];
    for (const arm of ["old", "scope"] as const) for (const spec of cases) for (let repeat = 0; repeat < 3; repeat++) {
      const { items, blocks, draftDecisions } = specimen(spec);
      const config = { LLM_CHAT_PROVIDER: "vercel-ai-gateway", AI_GATEWAY_MODEL: "openai/gpt-6-luna",
        AI_GATEWAY_REASONING_EFFORT: "none", AI_GATEWAY_STREAM: "0",
        AI_GATEWAY_API_KEY: "offline-capture-only",
        IDENTITY_REVIEW_REFERENT_SCOPE: arm === "old" ? "0" : "1",
        // The current chapter owner invokes comparisons with naming split off;
        // all other comparison/reconsideration flags retain their defaults.
        IDENTITY_REVIEW_DESIGNATION_SCOPE: "0" } as IngestionConfig;
      let captured: Omit<Capture, "ownerDecisions" | "acceptedComparisons"> | null = null;
      seam.handler = async (schema, messages, tools, execute, options) => {
        const packet = JSON.parse(messages[1].content);
        const first = packet.currentReferent.referentHandle === "r0";
        const inspectedCandidate = first ? null : await execute("inspect_candidate", { candidateHandle: "c0" });
        const value = first ? { currentMeaning: spec.id === "drink_vs_recipe" ? "The drink ember tea." : "Mara, a healer.",
          comparisons: [], ifNoPriorMatch: "new", designationKind: "name" }
          : { currentMeaning: spec.currentMeaning, comparisons: [{ candidateHandle: "c0",
            relationship: spec.relationship, candidateMeaning: spec.id === "drink_vs_recipe"
              ? "The drink ember tea." : "Mara, a healer.",
            rationale: "Synthetic source-controlled disposition." }],
            ifNoPriorMatch: "new", designationKind: spec.designationKind };
        options.onTrace?.({ phase: "assistant", turn: 1, content: JSON.stringify(value),
          doneReason: "stop", toolCalls: [], toolsEnabled: true });
        expect(options.finalReadiness?.()).toEqual({ ready: true });
        if (!first) {
          const wire = { schema: z.toJSONSchema(schema), messages, tools };
          captured = { arm, caseId: spec.id, repeat, wire, wireHash: sha(JSON.stringify(wire)),
            inspectedCandidate, fixtureResponse: value };
        }
        return schema.parse(value);
      };
      const reviewed = await reviewIdentityComparisons({ config, chapter: 2, items, blocks, draftDecisions,
        historian: {} as Historian, priorObjectHandle: (target) => target.candidateHandle });
      expect(captured).not.toBeNull();
      expect(reviewed.review.decisions[1]).toMatchObject({ decision: spec.expected,
        targetHandle: spec.expected === "existing" ? "r0" : null });
      captures.push({ ...captured!, ownerDecisions: reviewed.review.decisions,
        acceptedComparisons: reviewed.acceptedComparisons });
    }
    expect(captures).toHaveLength(24);
    for (const spec of cases) for (let repeat = 0; repeat < 3; repeat++) {
      const old = captures.find((capture) => capture.arm === "old" && capture.caseId === spec.id && capture.repeat === repeat)!;
      const scoped = captures.find((capture) => capture.arm === "scope" && capture.caseId === spec.id && capture.repeat === repeat)!;
      const oldPrompt = (old.wire.messages as Array<{ content: string }>)[0]!.content;
      const scopedPrompt = (scoped.wire.messages as Array<{ content: string }>)[0]!.content;
      expect(scopedPrompt).toContain('the supplied mention "Level 4" denotes the level');
      expect(scopedPrompt.replace(' In "I am Mara, a Level 4 healer", the supplied mention "Level 4" denotes the level, not Mara. A title or description used to address or identify Mara can still denote Mara; a rank or class mentioned within that description does not become her identity merely because she holds it.', "")).toBe(oldPrompt);
      expect({ ...scoped.wire, messages: (scoped.wire.messages as Array<{ role: string; content: string }>).map((message, index) => index === 0 ? { ...message, content: oldPrompt } : message) }).toEqual(old.wire);
    }
    const sourceHashes = Object.fromEntries(await Promise.all([
      "packages/ingest/src/pipeline/identity-review-comparisons.ts",
      "packages/ingest/src/pipeline/identity-review.ts",
      "packages/ingest/src/pipeline/ollama.ts",
      "packages/ingest/src/config.ts",
      "packages/llm/src/index.ts",
      "packages/ingest/src/audit/identity-referent-scope-no-send.test.ts",
    ].map(async (name) => [name, sha(await readFile(resolve(workspace, name)))] as const)));
    await mkdir(output, { recursive: true });
    await writeFile(resolve(output, "manifest.json"), JSON.stringify({
      protocol: "pretransport_structured_owner_call_no_send_v1",
      limitation: "Fixture-authored responses exercise controller mechanics only; no model judgment, HTTP wire, or recorded Chapter 21 replay is claimed.",
      transportSelection: { provider: "vercel-ai-gateway", model: "openai/gpt-6-luna",
        reasoning: "none", stream: false, credential: "inert_prepare_only" },
      repetitionsPerArm: 3, arms: ["old", "scope"], controls: cases.map(({ id, expected, relationship }) => ({ id, expected, relationship })),
      sourceHashes, captures,
    }, null, 2));
  });
});
