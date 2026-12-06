import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { selectReaderDesignation } from "../../../db/src/reader/policies";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { assignmentPartitionComponents, buildChapterAssignmentReviewItems, materializeChapterAssignments, type ChapterAssignmentDecision } from "./identity-review";
import { buildObjectNamingRequest, materializeReviewedObjectNames, namingChapterSource, reviewObjectNaming, type ObjectNamingDecision } from "./identity-review-naming";
import { identityReviewTestConfig } from "./identity-review-test-support";

function fixture(names: string[], source: string[], roots: number[]) {
  const blocks: SourceBlock[] = source.map((text, i) => ({ id: `b${i}`, order: i, kind: "paragraph", text,
    startCodePoint: i * 1000, endCodePoint: i * 1000 + [...text].length }));
  const assignments: ResolutionReviewAssignment[] = names.map((preferredName, i) => ({
    entity: { candidateId: `c${i}`, ref: `new:${i}`, preferredName, kind: "person", nameKind: "name", blockId: `b${i}`, evidenceQuote: source[i]! },
    context: source.join("\n"), priorCandidateSetId: `set${i}`, priorCandidates: [],
    initialDecision: { referentId: `c${i}`, decision: "new", candidateHandle: null, designationKind: null },
    initialTarget: null, initialPriorReference: null,
  }));
  const items = buildChapterAssignmentReviewItems(assignments, blocks);
  const decisions: ChapterAssignmentDecision[] = roots.map((root, i) => ({ referentHandle: `r${i}`,
    decision: root === i ? "new" : "existing", targetHandle: root === i ? null : `r${root}`, designationKind: "name", rationale: "Frozen partition." }));
  const components = assignmentPartitionComponents(items, decisions, () => { throw new Error("Unexpected prior"); });
  return { assignments, blocks, items, decisions, components };
}
const historian = {} as Historian;
async function materialize(f: ReturnType<typeof fixture>, values: ObjectNamingDecision[]) {
  const before = await materializeChapterAssignments({ ...f, historian, priorReferenceOffset: 0 });
  const naming = values.map((value, i) => ({ ...value, rootHandle: f.components[i]!.root.targetHandle,
    memberHandles: f.components[i]!.members.map(m => m.referentHandle) }));
  return { before, naming, after: materializeReviewedObjectNames({ ...f, materialized: before, naming }) };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("independent identity, admission and heading contracts", () => {
  it("keeps the original identity root when a later occurrence supplies the heading", async () => {
    const f = fixture(["captain", "Nera Ives", "Nera"], ["The captain entered.", "The captain was Nera Ives.", "Nera replied."], [0, 0, 0]);
    const decisions = JSON.stringify(f.decisions);
    const { before, after } = await materialize(f, [{ primary: { referentHandle: "r1", text: "Nera Ives", kind: "name" },
      admissions: { r0: "contextual", r1: "reusable", r2: "reusable" } }]);
    expect(JSON.stringify(f.decisions)).toBe(decisions);
    expect(after.referenceMap).toBe(before.referenceMap);
    expect(after.kindAssignments).toBe(before.kindAssignments);
    expect(after.output.entities[0]).toMatchObject({ ref: "new:0", candidateId: "c0", preferredName: "Nera Ives", blockId: "b1", evidenceQuote: "The captain was Nera Ives." });
    expect(after.output.aliases.map(a => a.name)).toEqual(["Nera"]);
    expect(after.mentionBindings[0]).toMatchObject({ text: "captain", designation: null, entityRef: "new:0", blockId: "b0" });
  });

  it("retains a name and qualified heading from the SAME occurrence without merging namesakes", async () => {
    const f = fixture(["Corren", "Corren"], ["Corren the lamplighter waved.", "The other Corren was a dockhand."], [0, 1]);
    const { after } = await materialize(f, [
      { primary: { referentHandle: "r0", text: "Corren the lamplighter", kind: "name" }, admissions: { r0: "reusable" } },
      { primary: { referentHandle: "r1", text: "Corren the dockhand", kind: "name" }, admissions: { r1: "reusable" } },
    ]);
    expect(after.output.entities).toHaveLength(2);
    expect(after.output.aliases.map(a => [a.entityRef, a.name, a.nameKind])).toEqual([["new:0", "Corren", "alias"], ["new:1", "Corren", "alias"]]);
    expect(after.mentionBindings.every(m => m.designation?.text === "Corren")).toBe(true);
  });

  it("preserves exact distinct admitted spellings rather than normalizing one away", async () => {
    const f = fixture(["Nera", "NERA"], ["Nera arrived.", "Her code name was NERA."], [0, 0]);
    const { after } = await materialize(f, [{ primary: { referentHandle: "r0", text: "Nera", kind: "name" }, admissions: { r0: "reusable", r1: "reusable" } }]);
    expect(after.output.aliases.map(a => a.name)).toEqual(["NERA"]);
  });

  it("keeps an unnamed real person and every contextual binding without admitting Mother", async () => {
    const f = fixture(["Mother"], ["Mara's mother arrived."], [0]);
    const { after } = await materialize(f, [{ primary: { referentHandle: "r0", text: "Mara's mother", kind: "provisional" }, admissions: { r0: "contextual" } }]);
    expect(after.output.entities[0]).toMatchObject({ preferredName: "Mara's mother", nameKind: "provisional" });
    expect(after.output.aliases).toEqual([]);
    expect(after.mentionBindings[0]?.designation).toBeNull();
  });

  it("preserves prior name kind, matched designation, excerpt and chapter only in the naming packet", () => {
    const f = fixture(["Farid"], ["Mara's longtime mentor introduced himself as Farid."], [0]);
    f.assignments[0]!.priorCandidates.push({ candidateHandle: "candidate:0", name: "Mara's mentor", nameKind: "provisional", matchedDesignation: null,
      kind: "person", firstKnownChapter: 1, exactMatch: false, lexicalMatch: false, semanticDistance: null, excerpt: "Mara has an unnamed mentor." });
    const items = buildChapterAssignmentReviewItems(f.assignments, f.blocks);
    const decisions: ChapterAssignmentDecision[] = [{ ...f.decisions[0]!, decision: "existing", targetHandle: "p0" }];
    const old = assignmentPartitionComponents(items, decisions, () => "p0");
    const components = assignmentPartitionComponents(items, decisions, () => "p0", undefined, true);
    expect(old[0]!.root).not.toHaveProperty("priorDesignation");
    const request = buildObjectNamingRequest({ chapter: 2, component: components[0]!, components, blocks: f.blocks, items });
    expect(request.packet.object.priorDesignation).toMatchObject({ nameKind: "provisional", firstKnownChapter: 1, excerpt: "Mara has an unnamed mentor." });
    expect(request.headingSchema.safeParse({ primary: null }).success).toBe(true);
  });

  it("chapter-prefix layout drops per-object source and leaves the default request unchanged", () => {
    const f = fixture(["captain", "Nera Ives", "Mara"], ["The captain entered.", "The captain was Nera Ives.", "Mara waved."], [0, 0, 2]);
    const base = { chapter: 4, components: f.components, blocks: f.blocks, items: f.items };
    const plain = f.components.map((component) => buildObjectNamingRequest({ ...base, component }));
    const prefixed = f.components.map((component) => buildObjectNamingRequest({ ...base, component, chapterPrefix: true }));
    for (const request of plain) {
      expect(request.chapterSource).toBeNull();
      expect(Object.keys(request.packet).at(-1)).toBe("sourceBlocks");
    }
    for (const [index, request] of prefixed.entries()) {
      expect(request.packet).not.toHaveProperty("sourceBlocks");
      const { sourceBlocks: _dropped, ...rest } = plain[index]!.packet as typeof plain[number]["packet"] & { sourceBlocks?: unknown };
      expect(request.packet).toEqual(rest);
      // One chapter source for every object: the shared prefix.
      expect(request.chapterSource).toBe(namingChapterSource(4, f.blocks));
      expect(request.chapterSource).toContain("The captain was Nera Ives.");
    }
  });

  it("sends the default admission and heading requests byte for byte", async () => {
    // Invented story: a keeper named on a later occurrence (new, two members,
    // one with a prior card), a prior-corpus ferrywoman, and a new compass.
    const f = fixture(["the keeper", "Oren Vale", "Ilsa", "brass compass"],
      ["The keeper climbed the stair.", "The keeper was Oren Vale.", "Ilsa rowed the ferry across.", "A brass compass lay on the chart."], [0, 0, 2, 3]);
    f.assignments[0]!.priorCandidates.push({ candidateHandle: "candidate:4", name: "Keeper Vale", nameKind: "provisional", matchedDesignation: "keeper",
      kind: "person", firstKnownChapter: 1, exactMatch: false, lexicalMatch: true, semanticDistance: 0.3127, excerpt: "A keeper tends the north light." });
    f.assignments[2]!.priorCandidates.push({ candidateHandle: "candidate:0", name: "the ferrywoman", nameKind: "provisional", matchedDesignation: null,
      kind: "person", firstKnownChapter: 1, exactMatch: false, lexicalMatch: false, semanticDistance: null, excerpt: "An unnamed ferrywoman." });
    const items = buildChapterAssignmentReviewItems(f.assignments, f.blocks);
    const decisions: ChapterAssignmentDecision[] = f.decisions.map((d, i) => i === 2 ? { ...d, decision: "existing", targetHandle: "p0" } : d);
    const components = assignmentPartitionComponents(items, decisions, () => "p0", undefined, true);
    expect(components.map(c => c.root.source)).toEqual(["new", "prior_corpus", "new"]);
    const bodies: string[] = [];
    for (const component of components) {
      const handles = component.members.map(m => m.referentHandle);
      const replies = [JSON.stringify({ admissions: Object.fromEntries(handles.map(h => [h, "reusable"])) }),
        JSON.stringify({ primary: component.root.source === "prior_corpus" ? null : { referentHandle: handles.at(-1), text: "Oren Vale", kind: "name" } })];
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        return { ok: true, json: async () => ({ message: { role: "assistant", content: replies[(bodies.length - 1) % 2] },
          done_reason: "stop", prompt_eval_count: 1, eval_count: 1 }) };
      }));
      await reviewObjectNaming(identityReviewTestConfig, buildObjectNamingRequest({ chapter: 6, component, components, blocks: f.blocks, items }), { cache: false });
    }
    // Admission then heading per object, from the parent of the
    // IDENTITY_NAMING_CHAPTER_PREFIX removal (d111442).
    const packets = bodies.map(body => JSON.parse((JSON.parse(body) as { messages: { content: string }[] }).messages.at(-1)!.content) as Record<string, unknown>);
    expect(packets[0]).toHaveProperty("otherPriorObjects");
    expect(packets[2]).toMatchObject({ object: { existingLabel: "the ferrywoman" } });
    expect(packets.every(packet => "sourceBlocks" in packet)).toBe(true);
    expect(bodies.map(body => createHash("sha256").update(body).digest("hex"))).toEqual([
      "7a84eb790f65bd82ad1184d6951720958e194fa99fcfc91b7a3130a64c5c377b",
      "c68ec87aa158a8d34f5093d9b2ceea4072cd6f2cda3090b3158ce24083bed469",
      "1e048c12dedebbc8c2c4409e80dcf440ba28d3d7dfc514da4d55a0392b5a0c47",
      "3f3cc06db1c288b9334a4b0754092db20508882f76fc5da37457462bf67cd49d",
      "a3f777b209dd91ac8b530af611f084bde692967ab2a5e5aca25833ace190d2ea",
      "1fa3cc363ccd86dfff7b57015ff5b0443caf26f26c60c3483655b5a6656c8eb8",
    ]);
  });

  it("rejects missing coverage, foreign headings, changed partitions and invalid source mechanically", async () => {
    const f = fixture(["Nera"], ["Nera arrived."], [0]);
    const { before, naming } = await materialize(f, [{ primary: { referentHandle: "r0", text: "Nera", kind: "name" }, admissions: { r0: "reusable" } }]);
    const run = (value: typeof naming) => materializeReviewedObjectNames({ ...f, materialized: before, naming: value });
    expect(() => run([])).toThrow("COMPONENT_COVERAGE_INVALID");
    expect(() => run([{ ...naming[0]!, admissions: {} }])).toThrow("MEMBER_COVERAGE_INVALID");
    expect(() => run([{ ...naming[0]!, primary: null }])).toThrow("NEW_LABEL_MISSING");
    expect(() => run([{ ...naming[0]!, primary: { referentHandle: "r9", text: "Nera", kind: "name" } }])).toThrow("OUTSIDE_COMPONENT");
    expect(() => buildObjectNamingRequest({ ...f, chapter: 1, component: f.components[0]!, blocks: [] })).toThrow("SOURCE_BLOCK_MISSING");
    expect(() => buildObjectNamingRequest({ ...f, chapter: 1, component: f.components[0]!, blocks: [{ ...f.blocks[0]!, text: "Different source" }] })).toThrow("SOURCE_EVIDENCE_INVALID");
  });

  it("keeps a reviewed lowercase qualified heading ahead of its bare alias at the reader boundary", () => {
    const names = [
      { id: "old", text: "Nera", nameKind: "name", chapter: 1 },
      { id: "qualified", text: "original Nera", nameKind: "name", chapter: 2, namingReviewed: true },
      { id: "alias", text: "Nera", nameKind: "alias", chapter: 3, namingReviewed: true },
    ];
    expect(selectReaderDesignation("test", 1, names)?.sourceName.id).toBe("old");
    expect(selectReaderDesignation("test", 3, names)?.sourceName.id).toBe("qualified");
    expect(selectReaderDesignation("test", 3, names.map(n => ({ ...n, namingReviewed: false })))?.sourceName.id).toBe("old");
  });
});
