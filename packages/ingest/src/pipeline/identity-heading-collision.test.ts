import { describe, expect, it } from "vitest";
import { componentsOf, sameOf, type BatchedDecision, type FrozenChapter, type FrozenPrior } from "./identity-batched-core";
import {
  applyHeadingCollisionVerdicts,
  buildHeadingCollisionMessages,
  headingCollisionOutputSchema,
  headingCollisionPrompt,
  headingCollisionRowPrefix,
  selectHeadingCollisions,
  type NamedComponent,
} from "./identity-heading-collision";

const prior = (p: string, name: string): FrozenPrior => ({
  p, name, kind: "person", nameKind: "name", firstChapter: 2, claimCount: 3, claimChapters: null,
  designations: [], excerpts: [`${name} works.`], history: null,
});

// Shaped on run e Chapter 3: an "elder brother" whose own meaning names Benson,
// written with no comparison row, later headed "Benson" by naming.
const chapter: FrozenChapter = {
  format: "identity-batched-input-v1",
  chapter: 3,
  source: Array.from({ length: 12 }, (_, i) => ({ b: `b${i + 1}`, text: `Block ${i + 1}.` })),
  priors: [prior("p1", "Benson"), prior("p2", "Melissa"), prior("p3", "revolver")],
  distinctions: [],
  referents: [
    { r: "r1", text: "Benson", kind: "person", b: "b1", quote: "Benson", candidates: ["p1"], exact: ["p1"] },
    { r: "r2", text: "elder brother", kind: "person", b: "b6", quote: "elder brother", candidates: ["p1", "p2"], exact: [] },
    { r: "r3", text: "younger sister", kind: "person", b: "b7", quote: "younger sister", candidates: ["p2"], exact: [] },
    { r: "r4", text: "sister", kind: "person", b: "b9", quote: "his sister", candidates: ["p2"], exact: [] },
    { r: "r5", text: "cabinet", kind: "item", b: "b10", quote: "cabinet", candidates: [], exact: [] },
    { r: "r6", text: "Cabinet", kind: "organization", b: "b12", quote: "Cabinet", candidates: [], exact: [] },
  ],
};

const decision = (r: string, m: string, cmp: BatchedDecision["cmp"] = []): BatchedDecision =>
  ({ r, m, cmp, ifNoPrior: "new", dk: null, dt: null });

const decisions: BatchedDecision[] = [
  decision("r1", "Benson.", [{ h: "p1", hm: "a person: Benson", rel: "same" }]),
  decision("r2", "Klein's elder brother, Benson."),
  decision("r3", "Klein's younger sister, Melissa.", [{ h: "p2", hm: "a person: Melissa", rel: "uncertain" }]),
  decision("r4", "His sister, Melissa."),
  decision("r5", "A cabinet in the room."),
  decision("r6", "The government Cabinet.", [{ h: "r5", hm: "an item: a cabinet", rel: "different" }]),
];

const components: NamedComponent[] = [
  { members: ["r1"], prior: "p1", heading: "Benson" },
  { members: ["r2"], prior: null, heading: "Benson" },
  { members: ["r3"], prior: null, heading: "Melissa" },
  { members: ["r4"], prior: null, heading: "Melissa" },
  { members: ["r5"], prior: null, heading: "cabinet" },
  { members: ["r6"], prior: null, heading: "Cabinet" },
];

describe("selectHeadingCollisions", () => {
  it("selects equal headings only, once per pair, and keeps windows' different verdicts out", () => {
    const { collisions, distinguished } = selectHeadingCollisions(chapter, decisions, components);
    expect(collisions.map((c) => [c.key, c.heading, c.a.members, c.b.members, c.b.prior])).toEqual([
      // A new entity named like a prior it retrieved; the prior's chapter members ride along.
      ["k1", "Benson", ["r2"], ["r1"], "p1"],
      ["k2", "Melissa", ["r3"], [], "p2"],
      ["k3", "Melissa", ["r3"], ["r4"], null],
      ["k4", "Melissa", ["r4"], [], "p2"],
    ]);
    expect(distinguished.map((d) => [d.heading, d.a.members, d.b.members])).toEqual([["cabinet", ["r5"], ["r6"]]]);
  });

  it("never selects by anything but heading equality", () => {
    const renamed = components.map((c) => c.members[0] === "r2" ? { ...c, heading: "Klein's elder brother" } : c);
    const keys = selectHeadingCollisions(chapter, decisions, renamed).collisions.map((c) => c.a.members[0]);
    expect(keys).not.toContain("r2");
  });
});

describe("applyHeadingCollisionVerdicts", () => {
  const { collisions } = selectHeadingCollisions(chapter, decisions, components);
  const verdict = (rel: "same" | "different" | "uncertain") => ({ a: "a person: Klein's elder brother", b: "a person: Benson, Klein's elder brother", rel });

  it("changes nothing without a same verdict", () => {
    const verdicts = Object.fromEntries(collisions.map((c) => [c.key, verdict("uncertain")]));
    const out = applyHeadingCollisionVerdicts(chapter, decisions, collisions, verdicts);
    expect(out.decisions).toEqual(decisions);
    expect(out.joined).toEqual([]);
  });

  it("joins through the later first occurrence and marks the added row", () => {
    const out = applyHeadingCollisionVerdicts(chapter, decisions, collisions, { k1: verdict("same") });
    expect(out.added).toEqual([{ r: "r2", h: "r1" }]);
    const row = out.decisions.find((d) => d.r === "r2")!.cmp.at(-1)!;
    expect(row.rel).toBe("same");
    expect(row.hm.startsWith(headingCollisionRowPrefix)).toBe(true);
    const uf = componentsOf(out.decisions);
    expect(uf.find("r2")).toBe(uf.find("r1"));
  });

  it("anchors a prior without chapter members on a member that retrieved it, replacing its uncertain row", () => {
    const out = applyHeadingCollisionVerdicts(chapter, decisions, collisions, { k2: verdict("same") });
    expect(out.added).toEqual([{ r: "r3", h: "p2" }]);
    const rows = out.decisions.find((d) => d.r === "r3")!.cmp;
    expect(rows.filter((row) => row.h === "p2").map((row) => row.rel)).toEqual(["same"]);
  });

  it("refuses a join that would give one entity two priors", () => {
    // r2 joins prior p1 through r1; a later same verdict joining r2 with p2 would make one entity continue both.
    const twoPriors: NamedComponent[] = [...components.filter((c) => c.members[0] !== "r2"), { members: ["r2"], prior: null, heading: "Melissa" }];
    const selected = selectHeadingCollisions(chapter, decisions, twoPriors).collisions;
    const withBenson = applyHeadingCollisionVerdicts(chapter, decisions, collisions, { k1: verdict("same") }).decisions;
    const key = selected.find((c) => c.a.members[0] === "r2" && c.b.prior === "p2")!.key;
    const out = applyHeadingCollisionVerdicts(chapter, withBenson, selected, { [key]: verdict("same") });
    expect(out.conflicts).toEqual([key]);
    expect(out.decisions).toEqual(withBenson);
  });

  it("every applied set keeps at most one prior per entity (all verdict combinations)", () => {
    const keys = collisions.map((c) => c.key);
    for (let mask = 0; mask < 1 << keys.length; mask++) {
      const verdicts = Object.fromEntries(keys.map((k, i) => [k, verdict(mask & (1 << i) ? "same" : "different")]));
      const out = applyHeadingCollisionVerdicts(chapter, decisions, collisions, verdicts);
      const uf = componentsOf(out.decisions);
      const priorsByRoot = new Map<string, Set<string>>();
      for (const d of out.decisions) for (const h of sameOf(d).filter((x) => x.startsWith("p")))
        priorsByRoot.set(uf.find(d.r), (priorsByRoot.get(uf.find(d.r)) ?? new Set()).add(h));
      for (const set of priorsByRoot.values()) expect(set.size).toBeLessThanOrEqual(1);
      expect(out.joined.length + out.conflicts.length).toBe(keys.filter((_, i) => mask & (1 << i)).length);
    }
  });
});

describe("buildHeadingCollisionMessages", () => {
  const { collisions } = selectHeadingCollisions(chapter, decisions, components);
  const [system, user] = buildHeadingCollisionMessages(chapter, decisions, collisions.slice(0, 1));
  const packet = JSON.parse(user!.content);

  it("shows the pair with the owner's meanings, the prior card and nearby source only, never the heading", () => {
    expect(packet.pairs[0].heading).toBeUndefined();
    expect(user!.content).not.toContain("\"heading\"");
    expect(system!.content).toBe(headingCollisionPrompt);
    expect(headingCollisionPrompt).toContain("Preserve referent scope.");
    expect(packet.pairs[0].a.occurrences).toEqual([{ r: "r2", text: "elder brother", b: "b6", quote: "elder brother", m: "Klein's elder brother, Benson." }]);
    expect(packet.pairs[0].b.prior.name).toBe("Benson");
    expect(packet.pairs[0].b.occurrences.map((o: { r: string }) => o.r)).toEqual(["r1"]);
    // b1 +/- 3 and b6 +/- 3, nothing else.
    expect(packet.source.map((block: { b: string }) => block.b)).toEqual(["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8", "b9"]);
  });

  it("requires exactly one verdict per pair", () => {
    const schema = headingCollisionOutputSchema(collisions.slice(0, 2));
    expect(schema.safeParse({ k1: { a: "x", b: "x", rel: "same" } }).success).toBe(false);
    expect(schema.safeParse({ k1: { a: "x", b: "x", rel: "same" }, k2: { a: "y", b: "y", rel: "different" } }).success).toBe(true);
    expect(schema.safeParse({ k1: { a: "x", b: "x", rel: "same" }, k2: { a: "y", b: "y", rel: "different" }, k3: { a: "z", b: "z", rel: "same" } }).success).toBe(false);
  });
});
