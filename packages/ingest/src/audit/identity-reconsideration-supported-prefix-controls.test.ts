import { afterEach, describe, expect, it, vi } from "vitest";
import { buildInput, type CasesFile } from "./identity-reconsideration-local-controls";
import { reconsiderIdentityComponents, reconsiderationResponseSchema } from
  "../pipeline/identity-review-reconsideration";
import { structuredAgentChat } from "../pipeline/ollama";

vi.mock("../pipeline/ollama", async (original) => ({
  ...(await original<typeof import("../pipeline/ollama")>()),
  structuredAgentChat: vi.fn(),
}));

afterEach(() => {
  vi.mocked(structuredAgentChat).mockReset();
  vi.unstubAllGlobals();
});

function publicCase(positive: boolean): CasesFile["cases"][number] {
  const secondName = positive ? "Eastport Council" : "Westport Council";
  return {
    id: positive ? "source-positive" : "source-distinct", chapter: 19,
    blocks: [
      { id: "b0", text: "The Eastport Council set river tolls." },
      { id: "b1", text: positive
        ? "The same Eastport Council continued setting river tolls."
        : "The Westport Council opposed the Eastport Council; they were two separate councils." },
    ],
    priorCorpus: [{ key: "p0", entityRef: "11111111-1111-4111-8111-111111111111",
      name: "Eastport Council", excerpt: "Earlier Eastport Council set river tolls.",
      factRef: "11111111-1111-4111-8111-111111111112",
      factText: "The Eastport Council set river tolls." }],
    referents: [
      { handle: "r0", name: "Eastport Council", nameKind: "name", blockId: "b0",
        evidenceQuote: "Eastport Council", priorKeys: ["p0"] },
      { handle: "r1", name: secondName, nameKind: "name", blockId: "b1",
        evidenceQuote: secondName, priorKeys: ["p0"] },
    ],
    oldComponent: { members: ["r0"], priorKey: "p0", anchorReferentHandle: "r0" },
    selectedPriorKeys: [],
    comparisonHistory: [
      { referentHandle: "r0", currentMeaning: "The Eastport Council setting tolls.",
        candidateBindings: [{ candidateHandle: "c0", referentHandles: [],
          priorKey: "p0", anchorReferentHandle: "r0" }],
        comparisons: [{ candidateHandle: "c0", relationship: "same_object",
          candidateMeaning: "The earlier Eastport Council.", rationale: "The source continues it." }] },
      { referentHandle: "r1", currentMeaning: `The ${secondName} in the later source.`,
        candidateBindings: [{ candidateHandle: "c0", referentHandles: ["r0"],
          priorKey: "p0", anchorReferentHandle: "r0" }],
        comparisons: [{ candidateHandle: "c0", relationship: "same_object",
          candidateMeaning: "The earlier Eastport Council.", rationale: "A provisional join to revisit." }] },
    ],
  };
}

function proposal(positive: boolean, correction: "unsupported" | "corrected") {
  const linked = positive && correction === "corrected";
  const split = !positive && correction === "corrected";
  return reconsiderationResponseSchema.parse({
    objects: split ? [
      { objectId: "east", members: ["r0"], assignment: "prior",
        priorKey: "p0", anchorReferentHandle: "r0" },
      { objectId: "west", members: ["r1"], assignment: "new",
        priorKey: null, anchorReferentHandle: null },
    ] : [{ objectId: "joined", members: ["r0", "r1"], assignment: "prior",
      priorKey: "p0", anchorReferentHandle: "r0" }],
    meanings: [
      { referentHandle: "r0", currentMeaning: "The Eastport Council setting tolls.",
        evidenceBlockId: "b0", evidenceQuote: "Eastport Council" },
      { referentHandle: "r1", currentMeaning: positive
        ? "The same Eastport Council setting tolls again."
        : "The separate Westport Council opposing Eastport.",
        evidenceBlockId: "b1", evidenceQuote: positive ? "Eastport Council" : "Westport Council" },
    ],
    rowActions: [
      { rowId: "r0:0", action: "retain", replacements: [] },
      { rowId: "r1:0", action: "replace", replacements: [{
        endpoint: { kind: "original", id: "r1:0", anchorReferentHandle: null },
        relationship: linked ? "same_object" : split ? "different_objects" : "uncertain",
        candidateMeaning: "The earlier Eastport Council and its occurrence.",
        rationale: linked ? "The source explicitly says it is the same Council."
          : split ? "The source explicitly calls them separate councils."
            : "The earlier proposal does not establish this join.",
        evidenceBlockIds: ["b1"],
      }] },
    ],
  });
}

describe("supported-prefix feedback permits either source-controlled repair", () => {
  for (const positive of [true, false]) {
    it(positive ? "accepts a model-proposed positive judgment after unsupported feedback"
      : "accepts a model-proposed revised partition after unsupported feedback", async () => {
      const spec = publicCase(positive);
      const built = buildInput(spec);
      built.input.config = { ...built.input.config, SUPABASE_SERVICE_ROLE_KEY: "test",
        AI_GATEWAY_API_KEY: "test" };
      const native = vi.fn(() => { throw new Error("PUBLIC_CONTROL_NETWORK_FORBIDDEN"); });
      vi.stubGlobal("fetch", native);
      const first = proposal(positive, "unsupported");
      const corrected = proposal(positive, "corrected");
      vi.mocked(structuredAgentChat).mockImplementationOnce(async (_config, _schema, _messages,
        _tools, _execute, options) => {
        options?.onTrace?.({ phase: "assistant", content: JSON.stringify(first), toolCalls: [] } as never);
        expect(options?.finalReadiness?.()).toEqual(expect.objectContaining({ ready: false,
          progressKey: "IDENTITY_RECONSIDERATION_POSITIVE_SUPPORT_MISSING" }));
        options?.onTrace?.({ phase: "assistant", content: JSON.stringify(corrected), toolCalls: [] } as never);
        expect(options?.finalReadiness?.()).toEqual({ ready: true });
        return corrected;
      });
      const result = await reconsiderIdentityComponents(built.input, "inline", "open",
        "partition_supported");
      expect(result.response).toEqual(corrected);
      expect(result.groups.map((group) => ({ members: group.members.map((member) => member.item.handle),
        prior: group.prior?.key ?? null, createNew: group.createNew })))
        .toEqual(positive
          ? [{ members: ["r0", "r1"], prior: "p0", createNew: false }]
          : [{ members: ["r0"], prior: "p0", createNew: false },
            { members: ["r1"], prior: null, createNew: true }]);
      expect(native).not.toHaveBeenCalled();
    });
  }
});
