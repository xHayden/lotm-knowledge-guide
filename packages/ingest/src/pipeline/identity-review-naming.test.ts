import { describe, expect, it } from "vitest";
import { selectReaderDesignation } from "../../../db/src/reader/policies";
import type { SourceBlock } from "../epub/contracts";
import type { Historian } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { assignmentPartitionComponents, buildChapterAssignmentReviewItems, materializeChapterAssignments, type ChapterAssignmentDecision } from "./identity-review";
import { buildObjectNamingRequest, materializeReviewedObjectNames, namingChapterSource, type ObjectNamingDecision } from "./identity-review-naming";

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
