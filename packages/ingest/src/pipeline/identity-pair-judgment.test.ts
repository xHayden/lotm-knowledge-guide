import { describe, expect, it } from "vitest";
import { componentsOf, sameOf, type BatchedDecision, type FrozenChapter, type FrozenPrior } from "./identity-batched-core";
import { applyPairVerdicts, sideHandles, type CollisionSide, type CollisionVerdict, type HeadingCollision } from "./identity-pair-judgment";

const prior = (p: string, name: string): FrozenPrior => ({
  p, name, kind: "person", nameKind: "name", firstChapter: 2, claimCount: 3, claimChapters: null,
  designations: [], excerpts: [`${name} works.`], history: null,
});
const referent = (r: string, text: string, candidates: string[] = []) =>
  ({ r, text, kind: "person", b: `b${r.slice(1)}`, quote: text, candidates, exact: [] });

// Run e Chapter 3 and run f Chapter 6 in miniature: Klein continues p1; two
// Melissa pages; descriptions of her; "The Fool" retrieving two Zhou priors.
const chapter: FrozenChapter = {
  format: "identity-batched-input-v1",
  chapter: 3,
  source: Array.from({ length: 8 }, (_, i) => ({ b: `b${i + 1}`, text: `Block ${i + 1}.` })),
  priors: [prior("p1", "Klein Moretti"), prior("p2", "Melissa"), prior("p3", "Zhou Mingrui"), prior("p4", "Zhou Mingrui")],
  distinctions: [],
  referents: [
    referent("r1", "Klein", ["p1"]),
    referent("r2", "Melissa", ["p2"]),
    referent("r3", "younger sister", ["p1", "p2"]),
    referent("r4", "Melissa", ["p2"]),
    referent("r5", "sister"),
    referent("r6", "The Fool", ["p3", "p4"]),
    referent("r7", "mother"),
  ],
};
const decisions: BatchedDecision[] = chapter.referents.map((r) => ({
  r: r.r, m: `${r.text}.`, ifNoPrior: "new", dk: null, dt: null,
  cmp: r.r === "r1" ? [{ h: "p1", hm: "a person: Klein Moretti", rel: "same" }] : [],
}));

const side = (members: string[], p: string | null = null): CollisionSide => ({ members, prior: p });
const klein = side(["r1"], "p1");
const pair = (key: string, a: CollisionSide, b: CollisionSide): HeadingCollision => ({ key, heading: "", a, b });
const verdict = (rel: CollisionVerdict["rel"]): CollisionVerdict => ({ a: "side a", b: "side b", rel });
const apply = (pairs: HeadingCollision[], rels: Record<string, CollisionVerdict["rel"]>, constraints = [] as Array<{ a: string[]; b: string[] }>) =>
  applyPairVerdicts(chapter, decisions, pairs, Object.fromEntries(Object.entries(rels).map(([k, rel]) => [k, verdict(rel)])),
    { rowPrefix: "Test review: ", errorPrefix: "TEST", constraints });
const together = (out: { decisions: BatchedDecision[] }, x: string, y: string) => {
  const uf = componentsOf(out.decisions);
  return uf.find(x) === uf.find(y);
};

describe("applyPairVerdicts", () => {
  it("refuses a routed entity judged the same as two entities never judged the same as each other", () => {
    // "younger sister" same as Klein and same as a Melissa page would merge Klein and Melissa.
    const out = apply([pair("k1", side(["r3"]), klein), pair("k2", side(["r3"]), side(["r2"]))], { k1: "same", k2: "same" });
    expect(out.conflicts).toEqual(["k1", "k2"]);
    expect(out.reasons).toEqual({ k1: "several_targets", k2: "several_targets" });
    expect(out.decisions).toEqual(decisions);
  });

  it("never joins two entities a pair review called different, even through a third", () => {
    // An earlier review said the two Melissa pages differ; "sister" same as each must not join them.
    const separate = [{ a: ["r2"], b: ["r4"] }];
    const bridged = apply([pair("k1", side(["r5"]), side(["r2"])), pair("k2", side(["r5"]), side(["r4"]))], { k1: "same", k2: "same" }, separate);
    expect(bridged.joined).toEqual([]);
    expect(together(bridged, "r2", "r4")).toBe(false);
    // Two descriptions joining one page, where one review called the descriptions different.
    const star = apply([pair("k1", side(["r3"]), side(["r2"])), pair("k2", side(["r5"]), side(["r2"]))], { k1: "same", k2: "same" }, [{ a: ["r3"], b: ["r5"] }]);
    expect(star.conflicts).toEqual(["k1", "k2"]);
    expect(star.reasons).toEqual({ k1: "different", k2: "different" });
    expect(star.decisions).toEqual(decisions);
  });

  it("never joins two referents the windows called different, even as two descriptions of one target", () => {
    const windowsDiffer = decisions.map((d) => d.r === "r5" ? { ...d, cmp: [{ h: "r3", hm: "a person: younger sister", rel: "different" as const }] } : d);
    const out = applyPairVerdicts(chapter, windowsDiffer, [pair("k1", side(["r3"]), side(["r2"])), pair("k2", side(["r5"]), side(["r2"]))],
      { k1: verdict("same"), k2: verdict("same") }, { rowPrefix: "Test review: ", errorPrefix: "TEST" });
    expect(out.reasons).toEqual({ k1: "different", k2: "different" });
    expect(out.decisions).toEqual(windowsDiffer);
  });

  it("applies this router's own different verdicts as constraints and returns them for later routers", () => {
    const out = apply([pair("k1", side(["r3"]), side(["r2"])), pair("k2", side(["r5"]), side(["r2"])), pair("k3", side(["r5"]), side(["r3"]))],
      { k1: "same", k2: "same", k3: "different" });
    expect(out.joined).toEqual([]);
    expect(out.different).toEqual([{ a: ["r5"], b: ["r3"] }]);
  });

  it("joins every description of one entity to it (a star at the target)", () => {
    const out = apply([pair("k1", side(["r3"]), side(["r2"])), pair("k2", side(["r5"]), side(["r2"]))], { k1: "same", k2: "same" });
    expect(out.joined).toEqual(["k1", "k2"]);
    expect(together(out, "r3", "r2") && together(out, "r5", "r2")).toBe(true);
  });

  it("joins a triangle the model judged on every side", () => {
    // The run e twins: r2 same as the prior and as r4, and r4 same as the prior.
    const melissa = side([], "p2");
    const out = apply([pair("k1", side(["r2"]), melissa), pair("k2", side(["r2"]), side(["r4"])), pair("k3", side(["r4"]), melissa)],
      { k1: "same", k2: "same", k3: "same" });
    expect(out.joined.sort()).toEqual(["k1", "k2", "k3"]);
    expect(together(out, "r2", "p2") && together(out, "r4", "p2")).toBe(true);
  });

  it("refuses a join to a candidate that itself joins elsewhere in the same request", () => {
    // sister -> younger sister, younger sister -> Melissa; sister was never judged against Melissa.
    const out = apply([pair("k1", side(["r5"]), side(["r3"])), pair("k2", side(["r3"]), side(["r2"]))], { k1: "same", k2: "same" });
    expect(out.joined).toEqual(["k2"]);
    expect(out.reasons).toEqual({ k1: "target_moves" });
    expect(together(out, "r5", "r2")).toBe(false);
  });

  it("refuses one entity continuing two priors, even when both are its duplicates", () => {
    const out = apply([pair("k1", side(["r6"]), side([], "p3")), pair("k2", side(["r6"]), side([], "p4"))], { k1: "same", k2: "same" });
    expect(out.conflicts).toEqual(["k1", "k2"]);
    expect(out.reasons.k1).toBe("several_targets");
    const twoPriors = apply([pair("k1", side(["r3"]), side([], "p2"))], { k1: "same" }).decisions;
    const again = applyPairVerdicts(chapter, twoPriors, [pair("k2", side(["r3"], "p2"), klein)], { k2: verdict("same") },
      { rowPrefix: "Test review: ", errorPrefix: "TEST" });
    expect(again.reasons).toEqual({ k2: "two_priors" });
  });

  it("does not depend on pair order", () => {
    const pairs = [pair("k1", side(["r3"]), side(["r2"])), pair("k2", side(["r5"]), side(["r3"])), pair("k3", side(["r7"]), side(["r2"])),
      pair("k4", side(["r6"]), side([], "p3")), pair("k5", side(["r4"]), side([], "p2"))];
    const rels = { k1: "same", k2: "same", k3: "same", k4: "same", k5: "different" } as const;
    const partition = (out: { decisions: BatchedDecision[] }) => {
      const uf = componentsOf(out.decisions);
      return chapter.referents.map((r) => chapter.referents.filter((o) => uf.find(o.r) === uf.find(r.r)).map((o) => o.r).join(","));
    };
    const forward = apply(pairs, rels);
    const backward = apply([...pairs].reverse(), rels);
    expect(partition(backward)).toEqual(partition(forward));
    expect([...backward.joined].sort()).toEqual([...forward.joined].sort());
    expect(backward.reasons).toEqual(forward.reasons);
  });

  it("only ever joins entities judged the same directly or through one target that does not move (all verdict combinations)", () => {
    const melissa = side([], "p2");
    const pairs = [pair("k1", side(["r3"]), klein), pair("k2", side(["r3"]), side(["r2"])), pair("k3", side(["r5"]), side(["r2"])),
      pair("k4", side(["r5"]), side(["r3"])), pair("k5", side(["r2"]), melissa), pair("k6", side(["r4"]), melissa)];
    const rels = ["same", "different", "uncertain"] as const;
    const id = (s: CollisionSide) => sideHandles(s)[0]!;
    for (let code = 0; code < 3 ** pairs.length; code++) {
      const chosen = Object.fromEntries(pairs.map((p, i) => [p.key, rels[Math.floor(code / 3 ** i) % 3]!]));
      const out = apply(pairs, chosen);
      const sameEdges = pairs.filter((p) => chosen[p.key] === "same").map((p) => [id(p.a), id(p.b)]);
      const judged = (x: string, y: string) => sameEdges.some(([u, v]) => (u === x && v === y) || (u === y && v === x));
      const entities = ["r1", "r2", "r3", "r4", "r5", "p2"];
      const uf = componentsOf(out.decisions);
      for (const x of entities) for (const y of entities) {
        if (x >= y || uf.find(x) !== uf.find(y) || (x === "r1" && y === "p1")) continue;
        const hub = entities.some((z) => (z === x || judged(x, z)) && (z === y || judged(y, z)));
        expect(hub, `${x}+${y} joined without a direct judgment (${JSON.stringify(chosen)})`).toBe(true);
      }
      for (const p of pairs.filter((p) => chosen[p.key] === "different"))
        expect(uf.find(id(p.a)) === uf.find(id(p.b)), `different pair ${p.key} joined`).toBe(false);
      const priors = new Map<string, Set<string>>();
      for (const d of out.decisions) for (const h of sameOf(d).filter((x) => x.startsWith("p")))
        priors.set(uf.find(d.r), (priors.get(uf.find(d.r)) ?? new Set()).add(h));
      for (const set of priors.values()) expect(set.size).toBeLessThanOrEqual(1);
      expect(out.joined.length + out.conflicts.length).toBe(sameEdges.length);
    }
  });
});
