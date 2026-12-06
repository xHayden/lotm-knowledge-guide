import { describe, expect, it } from "vitest";
import { sha256 } from "../lib/hash";
import type { BatchedDecision, FrozenChapter, FrozenPrior } from "./identity-batched-core";
import {
  buildHeadingCollisionMessages,
  collisionPairId,
  headingCollisionPrompt,
  selectHeadingCollisions,
  type NamedComponent,
} from "./identity-heading-collision";
import {
  meaningReferenceView,
  selectMeaningReferences,
  type ReferenceTarget,
} from "./identity-meaning-reference";

const prior = (p: string, name: string, kind = "person", nameKind = "name"): FrozenPrior => ({
  p, name, kind, nameKind, firstChapter: 2, claimCount: 3, claimChapters: null,
  designations: [], excerpts: [`${name} works.`], history: null,
});

// Shaped on run e Chapter 3 and run f Chapter 4: descriptions and an address
// decided new with no comparison row although their own meanings name someone.
const chapter: FrozenChapter = {
  format: "identity-batched-input-v1",
  chapter: 3,
  source: Array.from({ length: 14 }, (_, i) => ({ b: `b${i + 1}`, text: `Block ${i + 1}.` })),
  priors: [prior("p1", "Melissa"), prior("p2", "Zhou"), prior("p3", "revolver", "item", "provisional"), prior("p4", "Benson")],
  distinctions: [],
  referents: [
    { r: "r1", text: "Melissa", kind: "person", b: "b1", quote: "Melissa", candidates: ["p1"], exact: ["p1"] },
    { r: "r2", text: "younger sister", kind: "person", b: "b2", quote: "younger sister", candidates: ["p1"], exact: [] },
    { r: "r3", text: "towel", kind: "item", b: "b3", quote: "towel", candidates: ["p1"], exact: [] },
    { r: "r4", text: "Sir", kind: "identity", b: "b4", quote: "Sir", candidates: ["p2"], exact: [] },
    { r: "r5", text: "stranger", kind: "person", b: "b5", quote: "stranger", candidates: ["p1"], exact: [] },
    { r: "r6", text: "old lamp", kind: "item", b: "b6", quote: "old lamp", candidates: ["p3"], exact: [] },
    { r: "r7", text: "elder brother", kind: "person", b: "b7", quote: "elder brother", candidates: [], exact: [] },
    { r: "r8", text: "mother", kind: "person", b: "b8", quote: "mother", candidates: ["p1"], exact: [] },
    { r: "r9", text: "sister", kind: "person", b: "b9", quote: "his sister", candidates: ["p1"], exact: [] },
  ],
};

const decision = (r: string, m: string, cmp: BatchedDecision["cmp"] = []): BatchedDecision =>
  ({ r, m, cmp, ifNoPrior: "new", dk: null, dt: null });

const decisions: BatchedDecision[] = [
  decision("r1", "Melissa, awake.", [{ h: "p1", hm: "a person: Melissa", rel: "same" }]),
  decision("r2", "Klein's younger sister, Melissa."),
  decision("r3", "Melissa's towel."),
  decision("r4", "Sir, the address the woman uses for Zhou."),
  decision("r5", "A stranger named Melissandra."),
  decision("r6", "The lamp beside the revolver."),
  decision("r7", "Klein's elder brother, Benson."),
  decision("r8", "Their mother, whose cap Melissa wears.", [{ h: "r1", hm: "a person: Melissa", rel: "uncertain" }]),
  decision("r9", "His sister, Melissa."),
];

const target = (members: string[], prior: string | null, heading: string, names: string[]): ReferenceTarget =>
  ({ members, prior, heading, names });
const components: ReferenceTarget[] = [
  target(["r1"], "p1", "Melissa", ["Melissa"]),
  target(["r2"], null, "younger sister", []),
  target(["r3"], null, "towel", []),
  target(["r4"], null, "Sir", []),
  target(["r5"], null, "stranger", []),
  target(["r6"], null, "old lamp", []),
  target(["r7"], null, "elder brother", []),
  target(["r8"], null, "mother", []),
  target(["r9"], null, "his sister", []),
];
const asked = (pairs: ReturnType<typeof selectMeaningReferences>["pairs"]) =>
  pairs.map((p) => [p.key, p.a.members, p.b.members, p.b.prior, p.heading, p.via]);

describe("selectMeaningReferences", () => {
  it("selects only an exact whole-token name in the routed entity's own meaning, with a compatible kind and no window row", () => {
    const { pairs, capped } = selectMeaningReferences(chapter, decisions, components);
    expect(asked(pairs)).toEqual([
      // younger sister names Melissa, who continues p1 here.
      ["k1", ["r2"], ["r1"], "p1", "Melissa", ["r2"]],
      // An identity-kind address may denote a person: the retrieved prior Zhou, not continued here.
      ["k2", ["r4"], [], "p2", "Zhou", ["r4"]],
      ["k3", ["r9"], ["r1"], "p1", "Melissa", ["r9"]],
    ]);
    expect(capped).toEqual([]);
    // Not selected: the towel (item vs person), "Melissandra" (not the token
    // Melissa), the lamp (the revolver prior's heading is provisional, not a
    // name), the elder brother (Benson was neither retrieved nor continued, so
    // no row could anchor), and the mother (an uncertain window row exists).
    const routed = new Set(pairs.map((p) => p.a.members[0]));
    for (const r of ["r3", "r5", "r6", "r7", "r8"]) expect(routed.has(r)).toBe(false);
  });

  it("targets a new entity by the names naming gave it, and a row to another member does not cover it", () => {
    const named = components.map((c) => c.members[0] === "r2" ? { ...c, names: ["Melissa"] } : c);
    // Once naming heads r2's entity "Melissa", the mother's and the sister's
    // meanings name it too; the mother's row to r1 does not connect her to r2.
    expect(asked(selectMeaningReferences(chapter, decisions, named).pairs).map((p) => [p[1], p[2], p[3]])).toEqual([
      [["r2"], ["r1"], "p1"],
      [["r4"], [], "p2"],
      [["r8"], ["r2"], null],
      [["r9"], ["r1"], "p1"],
      [["r9"], ["r2"], null],
    ]);
  });

  it("leaves pairs the heading-collision router selected or distinguished to it", () => {
    const skip = new Set([collisionPairId({ members: ["r2"], prior: null }, { members: ["r1"], prior: "p1" })]);
    expect(asked(selectMeaningReferences(chapter, decisions, components, skip).pairs).map((p) => p[1])).toEqual([["r4"], ["r9"]]);
  });

  it("asks at most the cap, in source order, and lists the rest as capped", () => {
    const { pairs, capped } = selectMeaningReferences(chapter, decisions, components, new Set(), 2);
    expect(pairs.map((p) => p.a.members[0])).toEqual(["r2", "r4"]);
    expect(capped.map((p) => [p.key, p.a.members[0]])).toEqual([["k3", "r9"]]);
  });

  it("selects nothing when the meanings name nobody", () => {
    const plain = decisions.map((d) => ({ ...d, m: `The referent ${d.r}.` }));
    expect(selectMeaningReferences(chapter, plain, components).pairs).toEqual([]);
  });
});

describe("meaning-reference request", () => {
  const { pairs } = selectMeaningReferences(chapter, decisions, components);
  const messages = buildHeadingCollisionMessages(chapter, decisions, pairs, meaningReferenceView);
  const packet = JSON.parse(messages[1]!.content);

  it("never shows the window meanings that selected the pairs, nor the name that matched", () => {
    for (const d of decisions) expect(messages[1]!.content).not.toContain(d.m);
    expect(messages[1]!.content).not.toContain("\"m\"");
    expect(messages[1]!.content).not.toContain("\"heading\"");
    expect(messages[1]!.content).not.toContain("\"via\"");
    expect(packet.pairs[0].a.occurrences).toEqual([{ r: "r2", text: "younger sister", b: "b2", quote: "younger sister" }]);
    expect(packet.pairs[0].b.prior.name).toBe("Melissa");
    expect(messages[0]!.content).toBe(meaningReferenceView.prompt);
    expect(meaningReferenceView.prompt).not.toContain("meaning m");
    expect(meaningReferenceView.prompt).toContain("Preserve referent scope.");
  });

  it("leaves the heading-collision request byte-identical to its parent commit", () => {
    const parentChapter: FrozenChapter = {
      ...chapter,
      priors: [prior("p1", "Benson"), prior("p2", "Melissa"), prior("p3", "revolver")],
      source: chapter.source.slice(0, 12),
      referents: [
        { r: "r1", text: "Benson", kind: "person", b: "b1", quote: "Benson", candidates: ["p1"], exact: ["p1"] },
        { r: "r2", text: "elder brother", kind: "person", b: "b6", quote: "elder brother", candidates: ["p1", "p2"], exact: [] },
        { r: "r3", text: "younger sister", kind: "person", b: "b7", quote: "younger sister", candidates: ["p2"], exact: [] },
        { r: "r4", text: "sister", kind: "person", b: "b9", quote: "his sister", candidates: ["p2"], exact: [] },
        { r: "r5", text: "cabinet", kind: "item", b: "b10", quote: "cabinet", candidates: [], exact: [] },
        { r: "r6", text: "Cabinet", kind: "organization", b: "b12", quote: "Cabinet", candidates: [], exact: [] },
      ],
    };
    const parentDecisions: BatchedDecision[] = [
      decision("r1", "Benson.", [{ h: "p1", hm: "a person: Benson", rel: "same" }]),
      decision("r2", "Klein's elder brother, Benson."),
      decision("r3", "Klein's younger sister, Melissa.", [{ h: "p2", hm: "a person: Melissa", rel: "uncertain" }]),
      decision("r4", "His sister, Melissa."),
      decision("r5", "A cabinet in the room."),
      decision("r6", "The government Cabinet.", [{ h: "r5", hm: "an item: a cabinet", rel: "different" }]),
    ];
    const named: NamedComponent[] = [
      { members: ["r1"], prior: "p1", heading: "Benson" }, { members: ["r2"], prior: null, heading: "Benson" },
      { members: ["r3"], prior: null, heading: "Melissa" }, { members: ["r4"], prior: null, heading: "Melissa" },
      { members: ["r5"], prior: null, heading: "cabinet" }, { members: ["r6"], prior: null, heading: "Cabinet" },
    ];
    const { collisions } = selectHeadingCollisions(parentChapter, parentDecisions, named);
    // Digests computed at 12b7091 (exp/heading-collision) before this change.
    expect(sha256(headingCollisionPrompt)).toBe("8b7db0fd67a572280a39fd1ade82190112995e17a853d4a92c0ce727347cbd96");
    expect(sha256(JSON.stringify(buildHeadingCollisionMessages(parentChapter, parentDecisions, collisions))))
      .toBe("8e44a352b959059c090f21e8786d5e23fe23fe580a5323b4fa8d14a9f01b3600");
  });
});
