import "./identity-review-cache-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import { sha256 } from "../lib/hash";
import type { Historian, ResolutionCandidateCard } from "./historian";
import { buildReviewedIdentityContext } from "./identity-context";
import { headingCollisionPrompt, headingCollisionRowRationale } from "./identity-heading-collision";
import { meaningReferenceRowRationale, meaningReferenceView } from "./identity-meaning-reference";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { reviewChapterAssignments } from "./identity-review";
import { objectNamingAdmissionPrompt, objectNamingHeadingPrompt } from "./identity-review-naming";
import { identityReviewTestConfig } from "./identity-review-test-support";

// Run e Chapter 3 in miniature: the window decides "elder brother" new with no
// comparison row; naming heads it "Benson", the name of the prior it retrieved.
const texts = [
  "Klein sat at the desk.",
  "His elder brother came home late.",
  "Benson hung up his coat.",
];
const blocks: SourceBlock[] = texts.map((text, index) => ({
  id: `b${index + 1}`, order: index + 1, kind: "paragraph", text,
  startCodePoint: index * 100, endCodePoint: index * 100 + [...text].length,
}));
const kleinEntity = "11111111-1111-4111-8111-111111111111";
const bensonEntity = "22222222-2222-4222-8222-222222222222";
const entityByHandle: Record<string, string> = { "prior:klein": kleinEntity, "prior:benson": bensonEntity };

const card = (candidateHandle: string, name: string, exactMatch: boolean): ResolutionCandidateCard => ({
  candidateHandle, name, nameKind: "name", matchedDesignation: null, kind: "person", firstKnownChapter: 1,
  claimCount: 3, exactMatch, lexicalMatch: exactMatch, semanticDistance: 0.2, excerpt: `${name} excerpt`,
});
const assignment = (index: number, name: string, quote: string, priors: ResolutionCandidateCard[]): ResolutionReviewAssignment => ({
  entity: { candidateId: `entity:${index}`, ref: `new:${index}`, preferredName: name, kind: "person",
    nameKind: index === 1 ? "provisional" : "name", blockId: blocks[index]!.id, evidenceQuote: quote },
  context: texts.join("\n"),
  priorCandidateSetId: `set:${index}`,
  priorCandidates: priors,
  initialDecision: { referentId: `entity:${index}`, decision: "unresolved", candidateHandle: null, designationKind: null },
  initialTarget: null,
  initialPriorReference: null,
});
const assignments = [
  assignment(0, "Klein", "Klein", [card("prior:klein", "Klein Moretti", false)]),
  assignment(1, "elder brother", "elder brother", [card("prior:benson", "Benson", false), card("prior:klein", "Klein Moretti", false)]),
  assignment(2, "Benson", "Benson", [card("prior:benson", "Benson", true)]),
];
// Window handles: r1 Klein, r2 elder brother, r3 Benson; p1 Klein Moretti, p2 Benson.
const windowOutput = {
  decisions: [
    { r: "r1", m: "Klein.", cmp: [{ h: "p1", hm: "a person: Klein Moretti", rel: "same" }], ifNoPrior: "new", dk: null, dt: null },
    { r: "r2", m: "Klein's elder brother, Benson.", cmp: [], ifNoPrior: "new", dk: "provisional", dt: "elder brother" },
    { r: "r3", m: "Benson.", cmp: [{ h: "p2", hm: "a person: Benson", rel: "same" }], ifNoPrior: "new", dk: null, dt: null },
  ],
  priorDuplicates: [],
};

type Request = { model: string; messages: Array<{ role: string; content: string }> };

async function review(collisionVerdict: "same" | "uncertain", flag: "0" | "1" = "1", meaningFlag?: "0" | "1") {
  const requests: Request[] = [];
  const answer = (request: Request) => {
    const system = request.messages[0]!.content;
    if (system.startsWith(headingCollisionPrompt) || system.startsWith(meaningReferenceView.prompt)) {
      const pairs = JSON.parse(request.messages[1]!.content).pairs as Array<{ pair: string }>;
      return Object.fromEntries(pairs.map((p) => [p.pair, { a: "a person: Klein's elder brother", b: "a person: Benson", rel: collisionVerdict }]));
    }
    const admission = system.startsWith(objectNamingAdmissionPrompt);
    if (admission || system.startsWith(objectNamingHeadingPrompt)) {
      const packet = JSON.parse(request.messages[1]!.content) as {
        object: { source: string; occurrences: Array<{ referentHandle: string; text: string }> };
      };
      if (admission) return { admissions: Object.fromEntries(packet.object.occurrences.map((o) => [o.referentHandle, "contextual"])) };
      // Naming heads the lone "elder brother" Benson, as recorded in run e.
      const first = packet.object.occurrences[0]!;
      return { primary: packet.object.source === "new" ? { referentHandle: first.referentHandle, text: "Benson", kind: "name" } : null };
    }
    return windowOutput;
  };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)) as Request;
    requests.push(request);
    return { ok: true, json: async () => ({
      message: { role: "assistant", content: JSON.stringify(answer(request)) }, done_reason: "stop", prompt_eval_count: 1, eval_count: 1,
    }) };
  }));
  const historian = {
    resolutionCandidateEntityId: (_set: string, handle: string) => entityByHandle[handle] ?? null,
    issueResolutionReceipt: async () => "persistent-receipt",
    bindReferenceAlias: () => undefined,
  } as unknown as Historian;
  const config = {
    ...identityReviewTestConfig, IDENTITY_BATCHED_WINDOWS: "1" as const, IDENTITY_BATCHED_WINDOWS_MODEL: "batched-test",
    COMPONENT_KIND_REVIEW: "0" as const, IDENTITY_HEADING_COLLISION_REVIEW: flag,
    ...(meaningFlag ? { IDENTITY_MEANING_REFERENCE_REVIEW: meaningFlag } : {}),
  };
  const reviewed = await reviewChapterAssignments({ config, historian, chapter: 3, blocks, assignments, priorReferenceOffset: 0 });
  return { reviewed, requests };
}

const persist = (reviewed: Awaited<ReturnType<typeof review>>["reviewed"]) => {
  const finalEntityIdByRef = new Map<string, string>();
  for (const mention of reviewed.mentionBindings) if (!finalEntityIdByRef.has(mention.entityRef))
    finalEntityIdByRef.set(mention.entityRef, mention.entityRef.startsWith("new:") ? "33333333-3333-4333-8333-333333333333"
      // Prior references resolve to the stored entity of their known name.
      : reviewed.priorReferences.find((p) => p.receiptId === mention.entityRef)!.knownName === "Benson" ? bensonEntity : kleinEntity);
  return buildReviewedIdentityContext({
    bookId: "book", chapter: 3, runId: "run", documentId: "document", documentContentHash: sha256("document"),
    modelVersionId: "model", reviewInputHash: reviewed.reviewInputHash,
    sourceBlocks: blocks.map((block) => ({ ...block, databaseId: `db:${block.id}`, textHash: sha256(block.text) })),
    finalDecisions: reviewed.review.decisions, mentionBindings: reviewed.mentionBindings, finalEntityIdByRef,
    acceptedComparisons: reviewed.acceptedComparisons,
    priorCandidateBindings: [
      { candidateSetId: "set:0", candidateHandle: "prior:klein", entityId: kleinEntity, bookId: "book", boundaryChapter: 2 },
      { candidateSetId: "set:1", candidateHandle: "prior:benson", entityId: bensonEntity, bookId: "book", boundaryChapter: 2 },
      { candidateSetId: "set:1", candidateHandle: "prior:klein", entityId: kleinEntity, bookId: "book", boundaryChapter: 2 },
      { candidateSetId: "set:2", candidateHandle: "prior:benson", entityId: bensonEntity, bookId: "book", boundaryChapter: 2 },
    ],
  });
};

describe("heading-collision review in the chapter identity review", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is not asked with the flag off", async () => {
    const { reviewed, requests } = await review("same", "0");
    expect(requests.some((r) => r.messages[0]!.content.startsWith(headingCollisionPrompt))).toBe(false);
    expect(reviewed.review.decisions.map((d) => [d.referentHandle, d.decision])).toEqual([["r0", "existing"], ["r1", "new"], ["r2", "existing"]]);
  });

  it("joins the pair on a same verdict, names only the changed object again, and persists consistently", async () => {
    const { reviewed, requests } = await review("same");
    const asked = requests.filter((r) => r.messages[0]!.content.startsWith(headingCollisionPrompt));
    expect(asked).toHaveLength(1);
    expect(asked[0]!.model).toBe("batched-test");
    // The elder brother now continues the Benson prior with r2.
    expect(reviewed.review.decisions.map((d) => [d.referentHandle, d.decision])).toEqual([["r0", "existing"], ["r1", "existing"], ["r2", "existing"]]);
    expect(reviewed.toolTrace.map((t) => t.toolName)).toEqual(["identity_batched_handles", "identity_batched_window", "identity_heading_collision"]);
    const added = reviewed.acceptedComparisons.flatMap((c) => c.comparisons.filter((row) => row.rationale === headingCollisionRowRationale)
      .map((row) => [c.referentHandle, row.candidateHandle, row.relationship]));
    expect(added).toHaveLength(1);
    expect(added[0]![2]).toBe("same_object");
    // Naming: 2 calls per object first (Klein, elder brother, Benson), then 2 for the one changed object.
    const naming = requests.filter((r) => r.model === identityReviewTestConfig.OLLAMA_EXTRACTION_MODEL);
    expect(naming).toHaveLength(8);
    const context = persist(reviewed);
    expect(context.occurrences.map((o) => [o.referentHandle, o.entityId])).toEqual([
      ["r0", kleinEntity], ["r1", bensonEntity], ["r2", bensonEntity],
    ]);
  });

  it("keeps the windows' partition when the verdict is not same", async () => {
    const { reviewed } = await review("uncertain");
    expect(reviewed.review.decisions.map((d) => [d.referentHandle, d.decision])).toEqual([["r0", "existing"], ["r1", "new"], ["r2", "existing"]]);
    expect(reviewed.toolTrace.at(-1)!.toolName).toBe("identity_heading_collision");
    expect(reviewed.acceptedComparisons.some((c) => c.comparisons.some((row) => row.rationale === headingCollisionRowRationale))).toBe(false);
  });
});

describe("meaning-reference review in the chapter identity review", () => {
  afterEach(() => vi.unstubAllGlobals());
  const isMeaningReference = (r: Request) => r.messages[0]!.content.startsWith(meaningReferenceView.prompt);

  it("sends byte-identical requests with the flag off or unset", async () => {
    const unset = await review("same", "1");
    const off = await review("same", "1", "0");
    expect(JSON.stringify(off.requests)).toBe(JSON.stringify(unset.requests));
    expect(off.reviewed.review.decisions).toEqual(unset.reviewed.review.decisions);
    expect(off.reviewed.toolTrace.map((t) => t.toolName)).toEqual(unset.reviewed.toolTrace.map((t) => t.toolName));
  });

  it("leaves the heading-collision pair to that router and changes none of its requests", async () => {
    // The elder brother's meaning names Benson, which naming also made its
    // heading: the pair is the heading-collision router's, so nothing else is asked.
    const off = await review("same", "1", "0");
    const on = await review("same", "1", "1");
    expect(on.requests.some(isMeaningReference)).toBe(false);
    expect(JSON.stringify(on.requests)).toBe(JSON.stringify(off.requests));
  });

  it("asks without the selecting meaning and joins on a same verdict", async () => {
    const { reviewed, requests } = await review("same", "0", "1");
    expect(requests.some((r) => r.messages[0]!.content.startsWith(headingCollisionPrompt))).toBe(false);
    const asked = requests.filter(isMeaningReference);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.model).toBe("batched-test");
    expect(asked[0]!.messages[1]!.content).not.toContain(windowOutput.decisions[1]!.m);
    expect(asked[0]!.messages[1]!.content).not.toContain("\"m\"");
    expect(reviewed.review.decisions.map((d) => [d.referentHandle, d.decision])).toEqual([["r0", "existing"], ["r1", "existing"], ["r2", "existing"]]);
    expect(reviewed.toolTrace.map((t) => t.toolName)).toEqual(["identity_batched_handles", "identity_batched_window", "identity_meaning_reference"]);
    const added = reviewed.acceptedComparisons.flatMap((c) => c.comparisons.filter((row) => row.rationale === meaningReferenceRowRationale)
      .map((row) => [c.referentHandle, row.relationship]));
    // The row sits on the later first occurrence (Benson) toward the earlier one.
    expect(added).toEqual([["r2", "same_object"]]);
    expect(persist(reviewed).occurrences.map((o) => [o.referentHandle, o.entityId])).toEqual([
      ["r0", kleinEntity], ["r1", bensonEntity], ["r2", bensonEntity],
    ]);
  });

  it("keeps the windows' partition when the verdict is not same", async () => {
    const { reviewed } = await review("uncertain", "0", "1");
    expect(reviewed.review.decisions.map((d) => [d.referentHandle, d.decision])).toEqual([["r0", "existing"], ["r1", "new"], ["r2", "existing"]]);
    expect(reviewed.toolTrace.at(-1)!.toolName).toBe("identity_meaning_reference");
  });
});
