import { describe, expect, it } from "vitest";
import { sha256 } from "../lib/hash";
import { componentsOf, type BatchedDecision, type FrozenChapter, type FrozenPrior } from "./identity-batched-core";
import {
  buildHeadingCollisionMessages,
  headingCollisionPrompt,
  headingCollisionRouter,
  meaningReferenceRouter,
  routeIdentityPairs,
  selectHeadingCollisions,
  summarizePairRounds,
  type NamedComponent,
  type PairAsk,
  type PairRound,
} from "./identity-heading-collision";
import {
  meaningReferenceRowPrefix,
  meaningReferenceRowRationale,
  meaningReferenceView,
  mergeReferenceTargets,
  referenceNames,
  selectMeaningReferences,
  type ReferenceTarget,
} from "./identity-meaning-reference";
import { buildPairMessages } from "./identity-pair-judgment";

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
    const askedByHeading = [{ a: { members: ["r2"], prior: null }, b: { members: ["r1"], prior: "p1" } }];
    expect(asked(selectMeaningReferences(chapter, decisions, components, askedByHeading).pairs).map((p) => p[1])).toEqual([["r4"], ["r9"]]);
    // A pair covering it from the other side is left too.
    const reversed = [{ a: { members: ["r1"], prior: "p1" }, b: { members: ["r2"], prior: null } }];
    expect(asked(selectMeaningReferences(chapter, decisions, components, reversed).pairs).map((p) => p[1])).toEqual([["r4"], ["r9"]]);
  });

  it("targets a prior a member retrieved as an exact name only, but never routes an entity continuing a prior", () => {
    const exactOnly: FrozenChapter = { ...chapter, referents: chapter.referents.map((r) => r.r === "r4" ? { ...r, candidates: [], exact: ["p2"] } : r) };
    expect(asked(selectMeaningReferences(exactOnly, decisions, components).pairs).map((p) => [p[1], p[3]])).toContainEqual([["r4"], "p2"]);
    // Melissa continues p1; her meaning naming the elder brother's name does not route her.
    const naming = decisions.map((d) => d.r === "r1" ? { ...d, m: "Melissa, awake, watching Benson leave." } : d);
    const brother = components.map((c) => c.members[0] === "r7" ? { ...c, names: ["Benson"] } : c);
    expect(selectMeaningReferences(chapter, naming, brother).pairs.some((p) => p.a.members.includes("r1"))).toBe(false);
  });

  it("asks at most the cap, in source order, and lists the rest as capped", () => {
    const { pairs, capped } = selectMeaningReferences(chapter, decisions, components, [], 2);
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

describe("meaning-reference names", () => {
  it("counts naming's heading only when naming marked it a name, the continued prior's names, and reusable wordings", () => {
    const card = { ...prior("p9", "Audrey Hall"), designations: ["Miss Hall"] };
    expect(referenceNames({ text: "Melissa", kind: "name" }, null, [])).toEqual(["Melissa"]);
    expect(referenceNames({ text: "Melissa", kind: "provisional" }, null, [])).toEqual([]);
    expect(referenceNames(null, card, [])).toEqual(["Audrey Hall", "Miss Hall"]);
    expect(referenceNames(null, { ...card, nameKind: "provisional" }, [])).toEqual(["Miss Hall"]);
    expect(referenceNames({ text: "the girl", kind: "provisional" }, null, ["Melissa", "Melissa"])).toEqual(["Melissa"]);
  });
});

describe("mergeReferenceTargets", () => {
  it("turns what the heading-collision review joined into one target with every member, the prior and all names", () => {
    const named = components.map((c) => c.members[0] === "r2" ? { ...c, names: ["Melissa", "younger sister"] } : c);
    const joined = decisions.map((d) => d.r === "r2" ? { ...d, cmp: [{ h: "r1", hm: "Heading-collision review: Melissa", rel: "same" as const }] } : d);
    const merged = mergeReferenceTargets(chapter, joined, named);
    expect(merged).toHaveLength(named.length - 1);
    expect(merged.find((t) => t.members.includes("r2"))).toEqual({ members: ["r1", "r2"], prior: "p1", heading: "Melissa", names: ["Melissa", "younger sister"] });
    // Untouched targets are returned as they were.
    expect(merged.find((t) => t.members[0] === "r4")).toBe(named.find((t) => t.members[0] === "r4"));
    // A new entity joined to a prior with no chapter members gains that prior and its names.
    const toPrior = decisions.map((d) => d.r === "r7" ? { ...d, cmp: [{ h: "p4", hm: "Heading-collision review: Benson", rel: "same" as const }] } : d);
    expect(mergeReferenceTargets(chapter, toPrior, components).find((t) => t.members[0] === "r7"))
      .toEqual({ members: ["r7"], prior: "p4", heading: "elder brother", names: ["Benson"] });
  });
});

describe("routeIdentityPairs", () => {
  // Naming headed the younger sister "Melissa": the heading-collision review
  // pairs her with Melissa (p1); the sister's meaning also names Melissa.
  const named = components.map((c) => c.members[0] === "r2" ? { ...c, heading: "Melissa", names: ["Melissa"] } : c);
  const run = async (rels: Record<string, Record<string, "same" | "different" | "uncertain">>, cacheHit = true) => {
    const asked: Array<{ operation: string; pairs: unknown[]; content: string }> = [];
    const ask: PairAsk = async (router, pairs, messages) => {
      asked.push({ operation: router.operation, pairs: pairs.map((p) => [p.a.members, p.b.members, p.b.prior]), content: messages[1]!.content });
      return { verdicts: Object.fromEntries(pairs.map((p) => [p.key, { a: "side a", b: "side b", rel: rels[router.operation]?.[p.key] ?? "uncertain" }])), cacheHit };
    };
    const routed = await routeIdentityPairs({ chapter, decisions, named, headingCollisions: true, meaningReferences: true, ask });
    return { asked, routed };
  };

  it("asks the heading-collision review first and selects meaning references on the entities it left", async () => {
    const { asked, routed } = await run({ identity_heading_collision: { k1: "same" }, identity_meaning_reference: { k1: "same", k2: "same" } });
    expect(asked.map((a) => a.operation)).toEqual(["identity_heading_collision", "identity_meaning_reference"]);
    expect(asked[0]!.pairs).toEqual([[["r2"], ["r1"], "p1"]]);
    // The sister is asked once, about the whole joined Melissa (both members shown), not about each part.
    expect(asked[1]!.pairs).toEqual([[["r4"], [], "p2"], [["r9"], ["r1", "r2"], "p1"]]);
    expect(JSON.parse(asked[1]!.content).pairs[1].b.occurrences.map((o: { r: string }) => o.r)).toEqual(["r1", "r2"]);
    const uf = componentsOf(routed.decisions);
    expect(uf.find("r9")).toBe(uf.find("r1"));
    expect(uf.find("r2")).toBe(uf.find("r1"));
    // Each router marks its own rows.
    const sisterRow = routed.decisions.find((d) => d.r === "r9")!.cmp.at(-1)!;
    expect(sisterRow.hm.startsWith(meaningReferenceRowPrefix)).toBe(true);
    const { added } = summarizePairRounds(routed.rounds, "m", 3);
    expect(added.map((row) => [row.r, row.h, row.rationale === meaningReferenceRowRationale])).toEqual([
      ["r2", "r1", false], ["r4", "p2", true], ["r9", "r1", true],
    ]);
  });

  it("refuses the sister's joins when the heading-collision review kept the two Melissas apart", async () => {
    const { asked, routed } = await run({ identity_heading_collision: { k1: "different" }, identity_meaning_reference: { k3: "same", k4: "same" } });
    // The younger sister's own pair with Melissa was the heading-collision review's; the sister names both.
    expect(asked[1]!.pairs).toEqual([[["r4"], [], "p2"], [["r8"], ["r2"], null], [["r9"], ["r1"], "p1"], [["r9"], ["r2"], null]]);
    const mr = routed.rounds[1]!.applied!;
    expect(mr.conflicts).toEqual(["k3", "k4"]);
    expect(mr.reasons).toEqual({ k3: "several_targets", k4: "several_targets" });
    const uf = componentsOf(routed.decisions);
    expect(uf.find("r1")).not.toBe(uf.find("r2"));
  });

  it("keeps two entities the heading-collision review called different apart when both are judged the same as a third", async () => {
    // Both sisters are headed Melissa (the first review calls them different); both meanings name Klein, a retrieved prior.
    const withKlein: FrozenChapter = {
      ...chapter,
      priors: [...chapter.priors, prior("p5", "Klein")],
      referents: chapter.referents.map((r) => (r.r === "r2" || r.r === "r9") ? { ...r, candidates: [...r.candidates, "p5"] } : r),
    };
    const meanings = decisions.map((d) => d.r === "r2" ? { ...d, m: "Klein's younger sister, Melissa." } : d.r === "r9" ? { ...d, m: "Klein's sister, Melissa." } : d);
    const sisters = named.map((c) => c.members[0] === "r9" ? { ...c, heading: "Melissa", names: ["Melissa"] } : c);
    const ask: PairAsk = async (router, pairs) => ({ cacheHit: true, verdicts: Object.fromEntries(pairs.map((p) => [p.key, { a: "a", b: "b",
      rel: router === headingCollisionRouter
        ? (p.a.members[0] === "r2" && p.b.members[0] === "r9" ? "different" : "uncertain")
        : (p.b.prior === "p5" ? "same" : "uncertain") }])) });
    const routed = await routeIdentityPairs({ chapter: withKlein, decisions: meanings, named: sisters, headingCollisions: true, meaningReferences: true, ask });
    const mr = routed.rounds[1]!;
    const toKlein = mr.pairs.filter((p) => p.b.prior === "p5").map((p) => p.key);
    expect(mr.pairs.filter((p) => p.b.prior === "p5").map((p) => p.a.members)).toEqual([["r2"], ["r9"]]);
    expect(toKlein.map((k) => mr.applied!.reasons[k])).toEqual(["different", "different"]);
    const uf = componentsOf(routed.decisions);
    expect(uf.find("r2")).not.toBe(uf.find("r9"));
  });

  it("does not ask the meaning-reference review when it is off", async () => {
    const asked: string[] = [];
    const ask: PairAsk = async (router, pairs) => {
      asked.push(router.operation);
      return { verdicts: Object.fromEntries(pairs.map((p) => [p.key, { a: "a", b: "b", rel: "uncertain" as const }])), cacheHit: true };
    };
    const routed = await routeIdentityPairs({ chapter, decisions, named, headingCollisions: true, meaningReferences: false, ask });
    expect(asked).toEqual(["identity_heading_collision"]);
    expect(routed.rounds.map((r) => r.router.operation)).toEqual(["identity_heading_collision"]);
  });
});

describe("summarizePairRounds", () => {
  const empty = (router: PairRound["router"], listed: Record<string, unknown>): PairRound =>
    ({ router, pairs: [], listed, messages: null, verdicts: null, applied: null, cacheHit: true });
  const side = { members: ["r2"], prior: null };

  it("traces a heading-collision chapter only when it selected or distinguished something, and the meaning-reference review always", () => {
    const distinguishedOnly = summarizePairRounds([empty(headingCollisionRouter, { collisions: [], distinguished: [{ heading: "x", a: side, b: side }] })], "m", 3);
    expect(distinguishedOnly.trace).toEqual([{ toolName: "identity_heading_collision",
      arguments: { promptVersion: headingCollisionRouter.promptVersion, model: "m", collisions: [], distinguished: [{ heading: "x", a: side, b: side }] }, result: null }]);
    expect(summarizePairRounds([empty(headingCollisionRouter, { collisions: [], distinguished: [] })], "m", 3).trace).toEqual([]);
    expect(summarizePairRounds([empty(meaningReferenceRouter, { pairs: [], capped: [] })], "m", 3).trace).toEqual([{ toolName: "identity_meaning_reference",
      arguments: { promptVersion: meaningReferenceRouter.promptVersion, model: "m", pairs: [], capped: [] }, result: null }]);
  });

  it("reports a cache miss of any asked router", async () => {
    const pairs = selectMeaningReferences(chapter, decisions, components).pairs.slice(0, 1);
    const messages = buildPairMessages(chapter, decisions, pairs, meaningReferenceView);
    const applied = { decisions, joined: [], conflicts: [], reasons: {}, added: [], different: [] };
    const asked = (cacheHit: boolean): PairRound => ({ router: meaningReferenceRouter, pairs, listed: { pairs, capped: [] }, messages,
      verdicts: { k1: { a: "a", b: "b", rel: "uncertain" } }, applied, cacheHit });
    expect(summarizePairRounds([asked(true)], "m", 3).cacheHit).toBe(true);
    expect(summarizePairRounds([empty(headingCollisionRouter, { collisions: [], distinguished: [] }), asked(false)], "m", 3).cacheHit).toBe(false);
    expect(summarizePairRounds([asked(false)], "m", 3).log).toEqual([{ stage: "identity_meaning_reference", chapter: 3, pairs: 1, capped: 0, joined: 0, conflicts: 0, cacheHit: false }]);
  });
});
