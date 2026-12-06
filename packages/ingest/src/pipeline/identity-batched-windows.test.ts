import "./identity-review-cache-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import { sha256 } from "../lib/hash";
import type { Historian, ResolutionCandidateCard } from "./historian";
import { buildReviewedIdentityContext } from "./identity-context";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { buildChapterAssignmentReviewItems, reviewChapterAssignments } from "./identity-review";
import {
  assembleBatchedReview,
  buildBatchedChapterInput,
  identityBatchedPriorDuplicatesEnabled,
  identityBatchedRequestArm,
  windowChatConfig,
  identityBatchedWindowsEnabled,
  signalToReviewHandles,
  toReviewHandles,
} from "./identity-batched-windows";
import { objectNamingAdmissionPrompt, objectNamingHeadingPrompt } from "./identity-review-naming";
import { chapterDistinctions } from "./identity-batched-core";
import { identityReviewTestConfig } from "./identity-review-test-support";

const texts = [
  "Zhou Mingrui woke in a strange room.",
  "The same man now answered to Klein Moretti.",
  "His elder brother, Benson, came in.",
];
const blocks: SourceBlock[] = texts.map((text, index) => ({
  id: `b${index + 1}`,
  order: index + 1,
  kind: "paragraph",
  text,
  startCodePoint: index * 100,
  endCodePoint: index * 100 + [...text].length,
}));

const zhouEntity = "11111111-1111-4111-8111-111111111111";
const lanternEntity = "22222222-2222-4222-8222-222222222222";
const entityByHandle: Record<string, string> = { "prior:zhou": zhouEntity, "prior:lantern": lanternEntity };

function card(candidateHandle: string, name: string, exactMatch: boolean): ResolutionCandidateCard {
  return {
    candidateHandle,
    name,
    nameKind: "name",
    matchedDesignation: null,
    kind: "person",
    firstKnownChapter: 1,
    claimCount: 3,
    exactMatch,
    lexicalMatch: exactMatch,
    semanticDistance: 0.2,
    excerpt: `${name} excerpt`,
  };
}

function assignment(index: number, name: string, quote: string, priors: ResolutionCandidateCard[],
  distinctions: ResolutionReviewAssignment["reviewedDistinctions"] = undefined): ResolutionReviewAssignment {
  return {
    entity: {
      candidateId: `entity:${index}`,
      ref: `new:${index}`,
      preferredName: name,
      kind: "person",
      nameKind: "name",
      blockId: blocks[index]!.id,
      evidenceQuote: quote,
    },
    context: texts.join("\n"),
    priorCandidateSetId: `set:${index}`,
    priorCandidates: priors,
    ...(distinctions ? { reviewedDistinctions: distinctions } : {}),
    initialDecision: { referentId: `entity:${index}`, decision: "unresolved", candidateHandle: null, designationKind: null },
    initialTarget: null,
    initialPriorReference: null,
  };
}

// Zhou and Klein both retrieved the Zhou prior; only Klein retrieved the
// lantern prior. Each candidate set has its own candidate handles.
const assignments = [
  assignment(0, "Zhou Mingrui", "Zhou Mingrui", [card("prior:zhou", "Zhou Mingrui", true)]),
  assignment(1, "Klein Moretti", "Klein Moretti", [
    card("prior:lantern", "Lantern Keeper", false),
    card("prior:zhou", "Zhou Mingrui", false),
  ], [{
    leftCandidateHandle: "prior:lantern", rightCandidateHandle: "prior:zhou", chapter: 1,
    recordId: "record:1", status: "historical_review_not_binding",
  }]),
  assignment(2, "Benson", "Benson", []),
];

const sharedHandles = new Map<string, string>();
const sharedPrior = (_set: string, handle: string) => {
  if (!sharedHandles.has(handle)) sharedHandles.set(handle, `p${sharedHandles.size}`);
  return sharedHandles.get(handle)!;
};

// One window, in window handles: r1 Zhou, r2 Klein, r3 Benson; p1 Zhou, p2 Lantern.
const windowOutput = {
  decisions: [
    { r: "r1", m: "the transmigrator's original self", cmp: [{ h: "p1", hm: "the stored Zhou", rel: "same" }], ifNoPrior: "new", dk: "name", dt: "Zhou Mingrui" },
    { r: "r2", m: "the same consciousness in a new body", cmp: [
      { h: "r1", hm: "the original self", rel: "same" },
      { h: "p2", hm: "an unrelated keeper", rel: "different" },
    ], ifNoPrior: "new", dk: null, dt: null },
    { r: "r3", m: "Klein's elder brother", cmp: [{ h: "r2", hm: "his younger brother", rel: "different" }], ifNoPrior: "new", dk: "name", dt: "Benson" },
  ],
  priorDuplicates: [],
} as const;

describe("batched identity windows", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is off by default and refuses an unsupported configuration instead of falling back", () => {
    expect(identityBatchedWindowsEnabled(identityReviewTestConfig)).toBe(false);
    expect(identityBatchedWindowsEnabled({ ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS: "1" })).toBe(true);
    expect(() => identityBatchedWindowsEnabled({
      ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS: "1", IDENTITY_REVIEW_SHARED_PRIOR_HANDLES: "0",
    })).toThrow("IDENTITY_BATCHED_WINDOWS_REQUIRES_SHARED_PRIOR_HANDLES");
    // The window model picks its own transport, so a Gateway pipeline is valid.
    expect(identityBatchedWindowsEnabled({
      ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS: "1", LLM_CHAT_PROVIDER: "vercel-ai-gateway",
    })).toBe(true);
  });

  it("maps IDENTITY_BATCHED_REQUEST to the offline request arms", () => {
    expect(identityBatchedRequestArm(identityReviewTestConfig)).toEqual({ decidedList: true });
    expect(identityBatchedRequestArm({ ...identityReviewTestConfig, IDENTITY_BATCHED_REQUEST: "full" })).toEqual({});
    expect(identityBatchedRequestArm({ ...identityReviewTestConfig, IDENTITY_BATCHED_REQUEST: "decided" })).toEqual({ decidedList: true });
    expect(identityBatchedRequestArm({ ...identityReviewTestConfig, IDENTITY_BATCHED_REQUEST: "compact" })).toEqual({ compact: true });
  });

  // 9d7a0f6's A/B contract: IDENTITY_MUST_COMPARE_CAP=0 restores the uncapped
  // mustCompare list on every request shape; unset keeps the cap.
  it("maps IDENTITY_MUST_COMPARE_CAP=0 to the uncapped arm on every request shape", () => {
    for (const request of [undefined, "full", "decided", "compact"] as const) {
      const config = { ...identityReviewTestConfig, IDENTITY_BATCHED_REQUEST: request };
      expect(identityBatchedRequestArm(config).uncappedMustCompare).toBeUndefined();
      expect(identityBatchedRequestArm({ ...config, IDENTITY_MUST_COMPARE_CAP: "0" })).toEqual({
        ...identityBatchedRequestArm(config),
        uncappedMustCompare: true,
      });
    }
  });

  it("keeps an inherited local window model local even when its name has a slash", () => {
    const local = { ...identityReviewTestConfig, OLLAMA_EXTRACTION_MODEL: "hf.co/someone/model:q4" };
    expect(windowChatConfig(local, local.OLLAMA_EXTRACTION_MODEL).LLM_CHAT_PROVIDER).toBe("ollama");
    const explicit = { ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS_MODEL: "openai/gpt-6-luna" };
    const gateway = windowChatConfig(explicit, "openai/gpt-6-luna");
    expect(gateway.LLM_CHAT_PROVIDER).toBe("vercel-ai-gateway");
    expect(gateway.AI_GATEWAY_MODEL).toBe("openai/gpt-6-luna");
    const explicitLocal = { ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS_MODEL: "inkling-2-mini:26b-a5b-nvfp4" };
    expect(windowChatConfig(explicitLocal, "inkling-2-mini:26b-a5b-nvfp4").LLM_CHAT_PROVIDER).toBe("ollama");
  });

  it("renders review items as the validated window input with a handle bijection", () => {
    const items = buildChapterAssignmentReviewItems(assignments, blocks, sharedPrior);
    const { chapter, itemByReferent, reviewPriorByWindowPrior } = buildBatchedChapterInput({ chapter: 2, blocks, items });
    expect(chapter.referents.map((referent) => [referent.r, referent.text, referent.candidates, referent.exact])).toEqual([
      ["r1", "Zhou Mingrui", ["p1"], ["p1"]],
      ["r2", "Klein Moretti", ["p2", "p1"], []],
      ["r3", "Benson", [], []],
    ]);
    // One card per stored prior object, even though two candidate sets exposed Zhou.
    expect(chapter.priors.map((prior) => [prior.p, prior.name, prior.claimCount, prior.excerpts])).toEqual([
      ["p1", "Zhou Mingrui", 3, ["Zhou Mingrui excerpt"]],
      ["p2", "Lantern Keeper", 3, ["Lantern Keeper excerpt"]],
    ]);
    expect(chapter.distinctions).toEqual([{ a: "p2", b: "p1", ch: 1 }]);
    expect(chapter.source).toEqual(blocks.map((block) => ({ b: block.id, text: block.text })));
    expect([...itemByReferent].map(([r, item]) => [r, item.handle])).toEqual([["r1", "r0"], ["r2", "r1"], ["r3", "r2"]]);
    expect(Object.fromEntries(reviewPriorByWindowPrior)).toEqual({ p1: "p0", p2: "p1" });
  });

  it("orders distinctions latest chapter first, then by first exposure, keeping the first orientation", () => {
    // The freezer assembles through the same chapterDistinctions; this order
    // is what a frozen chapter must reproduce byte for byte.
    const distinction = (left: string, right: string, chapter: number) => ({
      leftCandidateHandle: left, rightCandidateHandle: right, chapter,
      recordId: `record:${left}:${right}`, status: "historical_review_not_binding" as const,
    });
    const items = buildChapterAssignmentReviewItems([
      assignment(0, "Zhou Mingrui", "Zhou Mingrui", [
        card("prior:zhou", "Zhou Mingrui", true), card("prior:lantern", "Lantern Keeper", false), card("prior:mirror", "Mirror", false),
      ], [distinction("prior:lantern", "prior:zhou", 1), distinction("prior:mirror", "prior:lantern", 2)]),
      assignment(1, "Klein Moretti", "Klein Moretti", [
        card("prior:mirror", "Mirror", false), card("prior:zhou", "Zhou Mingrui", false), card("prior:lantern", "Lantern Keeper", false),
      ], [distinction("prior:zhou", "prior:lantern", 1), distinction("prior:mirror", "prior:zhou", 2)]),
      assignment(2, "Benson", "Benson", []),
    ], blocks, sharedPrior);
    const { chapter } = buildBatchedChapterInput({ chapter: 3, blocks, items });
    expect(chapter.priors.map((prior) => [prior.p, prior.name])).toEqual([["p1", "Zhou Mingrui"], ["p2", "Lantern Keeper"], ["p3", "Mirror"]]);
    // Chapter 2 rows in item order, then chapter 1; Klein's reversed
    // repeat of the Zhou/Lantern pair keeps Zhou's orientation.
    expect(chapter.distinctions).toEqual([{ a: "p3", b: "p2", ch: 2 }, { a: "p3", b: "p1", ch: 2 }, { a: "p2", b: "p1", ch: 1 }]);
    expect(chapterDistinctions([{ a: "p2", b: "p1", ch: 1 }, { a: "p3", b: "p2", ch: 2 }, { a: "p1", b: "p2", ch: 1 }, { a: "p3", b: "p1", ch: 2 }]))
      .toEqual(chapter.distinctions);
  });

  it("maps window decisions onto the comparison owner's decisions and comparison records", () => {
    const items = buildChapterAssignmentReviewItems(assignments, blocks, sharedPrior);
    const binding = buildBatchedChapterInput({ chapter: 2, blocks, items });
    const assembled = assembleBatchedReview({
      items, blocks,
      decisions: windowOutput.decisions.map((decision) => toReviewHandles(structuredClone(decision) as never, binding)),
    });
    // The Zhou component anchors on r0, the member that retrieved the prior;
    // a null designation kind falls back to extraction's emitted kind.
    expect(assembled.decisions).toEqual([
      expect.objectContaining({ referentHandle: "r0", decision: "existing", targetHandle: "p0", designationKind: "name" }),
      expect.objectContaining({ referentHandle: "r1", decision: "existing", targetHandle: "r0", designationKind: "name" }),
      expect.objectContaining({ referentHandle: "r2", decision: "new", targetHandle: null, designationKind: "name" }),
    ]);
    const klein = assembled.acceptedComparisons[1]!;
    expect(klein.candidateBindings).toEqual([
      { candidateHandle: "r0", referentHandles: ["r0"], priorTarget: null },
      { candidateHandle: "p1", referentHandles: [], priorTarget: { candidateSetId: "set:1", candidateHandle: "prior:lantern" } },
    ]);
    expect(klein.comparisons.map((row) => row.relationship)).toEqual(["same_object", "different_objects"]);
    expect(assembled.acceptedComparisons.map((record) => record.currentMeaning)).toEqual(
      windowOutput.decisions.map((decision) => decision.m));
  });

  it("maps a duplicate-prior signal onto review handles and drops one naming an unknown handle", () => {
    const items = buildChapterAssignmentReviewItems(assignments, blocks, sharedPrior);
    const binding = buildBatchedChapterInput({ chapter: 2, blocks, items });
    expect(signalToReviewHandles({ via: "r2", priors: ["p2", "p1"], why: "Same keeper." }, binding))
      .toEqual({ referentHandle: "r1", priorHandles: ["p1", "p0"], rationale: "Same keeper." });
    expect(signalToReviewHandles({ via: "r9", priors: ["p2", "p1"], why: "x" }, binding)).toBeNull();
    expect(signalToReviewHandles({ via: "r2", priors: ["p2", "p9"], why: "x" }, binding)).toBeNull();
  });

  it("records duplicate-prior signals only under the batched windows flag, with a 0 opt-out", () => {
    expect(identityBatchedPriorDuplicatesEnabled(identityReviewTestConfig)).toBe(false);
    expect(identityBatchedPriorDuplicatesEnabled({ ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS: "1" })).toBe(true);
    expect(identityBatchedPriorDuplicatesEnabled({
      ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS: "1", IDENTITY_BATCHED_PRIOR_DUPLICATES: "0",
    })).toBe(false);
  });

  it("leaves a component unresolved when no member chose new and none continues a prior", () => {
    const items = buildChapterAssignmentReviewItems([assignments[2]!], blocks, sharedPrior);
    const binding = buildBatchedChapterInput({ chapter: 2, blocks, items });
    const assembled = assembleBatchedReview({
      items, blocks,
      decisions: [toReviewHandles({ r: "r1", m: "a visitor", cmp: [], ifNoPrior: "unresolved", dk: null, dt: null }, binding)],
    });
    expect(assembled.decisions).toEqual([
      expect.objectContaining({ referentHandle: "r0", decision: "unresolved", targetHandle: null, designationKind: null }),
    ]);
  });

  it("runs the chapter review through one window and satisfies the persistent identity invariants", async () => {
    type Request = { model: string; think: unknown; messages: Array<{ role: string; content: string }> };
    const requests: Request[] = [];
    // Windows answer from windowOutput; the unchanged naming stage that owns
    // mention bindings afterwards gets a plain admission and heading.
    const answer = (request: Request) => {
      const system = request.messages[0]!.content;
      // structuredChat appends its response contract to the system prompt.
      const admission = system.startsWith(objectNamingAdmissionPrompt);
      if (admission || system.startsWith(objectNamingHeadingPrompt)) {
        const packet = JSON.parse(request.messages[1]!.content) as {
          object: { source: string; occurrences: Array<{ referentHandle: string; text: string }> };
        };
        const first = packet.object.occurrences[0]!;
        return admission
          ? { admissions: Object.fromEntries(packet.object.occurrences.map((o) => [o.referentHandle, "reusable"])) }
          : { primary: packet.object.source === "new" ? { referentHandle: first.referentHandle, text: first.text, kind: "name" } : null };
      }
      return windowOutput;
    };
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body)) as Request;
      requests.push(request);
      return {
        ok: true,
        json: async () => ({
          message: { role: "assistant", content: JSON.stringify(answer(request)) },
          done_reason: "stop",
          prompt_eval_count: 1,
          eval_count: 1,
        }),
      };
    }));
    const receipts: unknown[] = [];
    const localReceipts = new Map<string, string>();
    const historian = {
      resolutionCandidateEntityId: (_set: string, handle: string) => entityByHandle[handle] ?? null,
      issueResolutionReceipt: async (input: unknown) => {
        receipts.push(input);
        return `persistent-receipt:${receipts.length}`;
      },
      bindReferenceAlias: (local: string, persistent: string) => localReceipts.set(local, persistent),
    } as unknown as Historian;
    const config = {
      ...identityReviewTestConfig,
      IDENTITY_BATCHED_WINDOWS: "1" as const,
      IDENTITY_BATCHED_WINDOWS_MODEL: "batched-test",
      COMPONENT_KIND_REVIEW: "0" as const,
    };
    const reviewed = await reviewChapterAssignments({
      config, historian, chapter: 2, blocks, assignments, priorReferenceOffset: 0,
    });

    const windows = requests.filter((request) => request.model === "batched-test");
    expect(windows).toHaveLength(1);
    expect(windows[0]!.think).toBe(false);
    expect(JSON.stringify(windows[0]!.messages)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
    // Naming runs unchanged on the pipeline model: two calls per object.
    expect(requests.filter((request) => request.model === identityReviewTestConfig.OLLAMA_EXTRACTION_MODEL)).toHaveLength(4);
    expect(reviewed.review.decisions.map((decision) => [decision.referentHandle, decision.decision])).toEqual([
      ["r0", "existing"], ["r1", "existing"], ["r2", "new"],
    ]);
    expect(reviewed.toolTrace.map((entry) => entry.toolName)).toEqual(["identity_batched_handles", "identity_batched_window"]);

    // Persist exactly as ingest does: prior receipts resolve to the stored
    // entity, new refs receive fresh IDs.
    const finalEntityIdByRef = new Map<string, string>();
    for (const mention of reviewed.mentionBindings) {
      if (finalEntityIdByRef.has(mention.entityRef)) continue;
      finalEntityIdByRef.set(mention.entityRef, mention.entityRef.startsWith("new:")
        ? `33333333-3333-4333-8333-33333333333${finalEntityIdByRef.size}`
        : zhouEntity);
    }
    const context = buildReviewedIdentityContext({
      bookId: "book", chapter: 2, runId: "run", documentId: "document",
      documentContentHash: sha256("document"), modelVersionId: "model",
      reviewInputHash: reviewed.reviewInputHash,
      sourceBlocks: blocks.map((block) => ({ ...block, databaseId: `db:${block.id}`, textHash: sha256(block.text) })),
      finalDecisions: reviewed.review.decisions,
      mentionBindings: reviewed.mentionBindings,
      finalEntityIdByRef,
      acceptedComparisons: reviewed.acceptedComparisons,
      priorCandidateBindings: [
        { candidateSetId: "set:0", candidateHandle: "prior:zhou", entityId: zhouEntity, bookId: "book", boundaryChapter: 1 },
        { candidateSetId: "set:1", candidateHandle: "prior:lantern", entityId: lanternEntity, bookId: "book", boundaryChapter: 1 },
        { candidateSetId: "set:1", candidateHandle: "prior:zhou", entityId: zhouEntity, bookId: "book", boundaryChapter: 1 },
      ],
    });
    expect(context.occurrences.map((occurrence) => [occurrence.referentHandle, occurrence.entityId === zhouEntity])).toEqual([
      ["r0", true], ["r1", true], ["r2", false],
    ]);
    // Klein≠Lantern and Benson≠Klein persist as reviewed distinctions.
    expect(context.distinctions.map((row) => [row.referentHandle, row.candidateHandle])).toEqual([
      ["r1", "p1"], ["r2", "r1"],
    ]);
  });
});
