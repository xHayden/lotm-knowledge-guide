import { describe, expect, it } from "vitest";
import {
  assemblePrediction,
  BATCHED_INPUT_FORMAT,
  batchedWindowOutputSchema,
  buildPrefixContent,
  buildConsolidationMessages,
  buildWindowMessages,
  batchedSystemPrompt,
  systemPromptFor,
  windowPriorsFor,
  chapterRoster,
  consolidationIssues,
  mergesOf,
  exactPriorsFor,
  mustCompareFor,
  opaqueIdentifiersIn,
  chapterMatchesFor,
  planWindows,
  windowIssues,
  type BatchedWindowOutput,
  type FrozenChapter,
  type FrozenReferent,
} from "./identity-batched-core";
import { scoreChapter } from "../audit/identity-batched-score";

const referent = (r: string, b: string, extra: Partial<FrozenReferent> = {}): FrozenReferent => ({
  r, text: r, kind: "person", b, quote: r, candidates: [], exact: [], ...extra,
});
const chapter = (referents: FrozenReferent[], blocks = ["b1", "b2"]): FrozenChapter => ({
  format: BATCHED_INPUT_FORMAT,
  chapter: 5,
  source: blocks.map((b) => ({ b, text: b })),
  priors: [
    { p: "p1", name: "Nera", kind: "person", nameKind: "name", firstChapter: 1, claimCount: 3, claimChapters: [1], designations: [], excerpts: [], history: null },
    { p: "p2", name: "Nera Ives", kind: "person", nameKind: "name", firstChapter: 2, claimCount: 1, claimChapters: [2], designations: ["Captain Ives"], excerpts: [], history: null },
  ],
  distinctions: [],
  referents,
});
type Row = { h: string; hm: string; rel: "same" | "different" | "uncertain" };
const decision = (r: string, same: string[] = [], ifNoPrior: "new" | "unresolved" = "new", extra: Row[] = []) =>
  ({ r, m: `meaning of ${r}`, cmp: [...same.map((h) => ({ h, hm: `meaning of ${h}`, rel: "same" as const })), ...extra], ifNoPrior, dk: null, dt: null }) satisfies BatchedWindowOutput["decisions"][number];
const output = (decisions: BatchedWindowOutput["decisions"]): BatchedWindowOutput =>
  ({ decisions, priorDuplicates: [] });

describe("planWindows", () => {
  it("cuts only between source blocks once the target is reached", () => {
    const refs = [
      referent("r1", "b1"), referent("r2", "b1"), referent("r3", "b1"),
      referent("r4", "b2"), referent("r5", "b2"), referent("r6", "b3"),
    ];
    // Target 2: r1-r3 share a block, so the first cut waits for b2.
    expect(planWindows(refs, 2, 10)).toEqual([["r1", "r2", "r3"], ["r4", "r5"], ["r6"]]);
  });

  it("never exceeds max inside one long block, and merges a small tail", () => {
    const refs = Array.from({ length: 7 }, (_, i) => referent(`r${i + 1}`, "b1"));
    expect(planWindows(refs, 3, 3)).toEqual([["r1", "r2", "r3"], ["r4", "r5", "r6"], ["r7"]]);
    expect(planWindows(refs.slice(0, 5), 4, 6)).toEqual([["r1", "r2", "r3", "r4", "r5"]]);
  });
});

describe("request building", () => {
  const ch = chapter([referent("r1", "b1"), referent("r2", "b1", { exact: ["p1"] }), referent("r3", "b2")]);
  const windows = [["r1", "r2"], ["r3"]];

  it("keeps the system prompt and shared prefix byte-identical across windows", () => {
    const first = buildWindowMessages(ch, windows, 0, []);
    const second = buildWindowMessages(ch, windows, 1, [{ index: 0, content: "{\"decisions\":[]}" }]);
    expect(second.slice(0, 2)).toEqual(first.slice(0, 2));
    expect(first[0]!.content).toBe(batchedSystemPrompt);
    expect(second).toHaveLength(5);
    expect(second[3]).toEqual({ role: "assistant", content: "{\"decisions\":[]}" });
    const decide = JSON.parse(second[4]!.content);
    expect(decide.window).toBe("2 of 2");
    expect(decide.decide.map((entry: { r: string }) => entry.r)).toEqual(["r3"]);
    expect(Object.keys(decide.decide[0])).toEqual(["r", "text", "kind", "b", "quote", "candidates", "earlierMentions", "mustCompare"]);
    expect(JSON.parse(first[2]!.content).decide[1].mustCompare).toEqual(["p1"]);
  });

  it("compact arm: one bounded user turn with earlier decisions, default arm unchanged", () => {
    expect(systemPromptFor({})).toBe(batchedSystemPrompt);
    const compact = systemPromptFor({ compact: true });
    expect(compact).not.toBe(batchedSystemPrompt);
    expect(compact).toContain("leave out candidates that are clearly different");
    expect(compact).not.toContain("Compass Guild");
    const earlier = output([decision("r1", ["p1"]), decision("r2", ["r1"], "new", [{ h: "p2", hm: "x", rel: "different" }])]);
    const messages = buildWindowMessages(ch, windows, 1, [{ index: 0, content: JSON.stringify(earlier) }], { compact: true });
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "user"]);
    expect(messages[0]!.content).toBe(compact);
    expect(messages[1]).toEqual(buildWindowMessages(ch, windows, 0, [])[1]);
    const decide = JSON.parse(messages[2]!.content);
    expect(Object.keys(decide)).toEqual(["window", "decided", "priors", "priorDistinctions", "decide"]);
    expect(decide.decided).toEqual([["r1", "meaning of r1", ["p1"]], ["r2", "meaning of r2", ["r1"]]]);
    expect(JSON.parse(buildWindowMessages(ch, windows, 0, [], { compact: true })[2]!.content).decided).toEqual([]);
  });

  it("uses a fixed key order for the prefix", () => {
    expect(Object.keys(JSON.parse(buildPrefixContent(ch)))).toEqual(["chapter", "source", "referents"]);
    expect(Object.keys(JSON.parse(buildPrefixContent(ch)).referents[0])).toEqual(["r", "text", "kind", "b", "quote"]);
  });

  it("rejects history that is not strictly earlier", () => {
    expect(() => buildWindowMessages(ch, windows, 0, [{ index: 0, content: "{}" }])).toThrow("BATCHED_WINDOW_HISTORY_ORDER");
  });

  it("detects database identifiers and hashes", () => {
    expect(opaqueIdentifiersIn("r1 p2 b3")).toEqual([]);
    expect(opaqueIdentifiersIn("x a4a1e3d9-29bd-4421-8df6-3729bff0d5b8 y")).toHaveLength(1);
    expect(opaqueIdentifiersIn(`h ${"a".repeat(64)} h`)).toHaveLength(1);
  });
});

describe("window-local prior cards", () => {
  const base = chapter([
    referent("r1", "b1", { candidates: ["p1"] }),
    referent("r2", "b1"),
    referent("r3", "b2", { text: "Captain Ives" }),
  ]);
  const ch: FrozenChapter = {
    ...base,
    priors: [...base.priors, { ...base.priors[0]!, p: "p3", name: "Ives", designations: [] }],
    distinctions: [{ a: "p1", b: "p2", ch: 3 }, { a: "p2", b: "p3", ch: 4 }],
  };
  const windows = [["r1", "r2"], ["r3"]];

  it("shows each window only the cards retrieved or exact-matched for its referents", () => {
    const now = JSON.parse(buildWindowMessages(ch, windows, 0, [])[2]!.content);
    expect(Object.keys(now)).toEqual(["window", "priors", "priorDistinctions", "decide"]);
    expect(now.priors.map((prior: { p: string }) => prior.p)).toEqual(["p1"]);
    expect(now.priorDistinctions).toEqual([]);
    // Window 2 reaches p2 by exact designation only; p3 was never retrieved.
    const later = JSON.parse(buildWindowMessages(ch, windows, 1, [{ index: 0, content: "{}" }])[4]!.content);
    expect(later.priors.map((prior: { p: string }) => prior.p)).toEqual(["p2"]);
  });

  it("re-renders an earlier window without its cards once it is history", () => {
    const earlier = JSON.parse(buildWindowMessages(ch, windows, 1, [{ index: 0, content: "{}" }])[2]!.content);
    expect(Object.keys(earlier)).toEqual(["window", "decide"]);
  });

  it("lists only distinctions between priors shown together", () => {
    const wide: FrozenChapter = { ...ch, referents: ch.referents.map((r) => r.r === "r1" ? { ...r, candidates: ["p1", "p2"] } : r) };
    expect(windowPriorsFor(wide, ["r1", "r2"]).map((prior) => prior.p)).toEqual(["p1", "p2"]);
    expect(JSON.parse(buildWindowMessages(wide, windows, 0, [])[2]!.content).priorDistinctions).toEqual([["p1", "p2", 3]]);
  });
});

describe("chapterMatchesFor", () => {
  it("retrieves earlier mentions sharing a content word, nearest first, never by position alone", () => {
    const ch = chapter([
      referent("r1", "b1", { text: "Tingen Technical School" }),
      referent("r2", "b1", { text: "the city" }),
      referent("r3", "b3", { text: "Technical School" }),
      referent("r4", "b4", { text: "the old man" }),
      referent("r5", "b4", { text: "school" }),
    ], ["b1", "b2", "b3", "b4"]);
    expect(chapterMatchesFor(ch, "r5")).toEqual(["r3", "r1"]);
    expect(chapterMatchesFor(ch, "r4")).toEqual([]);
    expect(chapterMatchesFor(ch, "r3")).toEqual(["r1"]);
    expect(chapterMatchesFor(ch, "r2")).toEqual([]);
    expect(chapterMatchesFor(ch, "r1")).toEqual([]);
  });
});

describe("exact-name routing", () => {
  it("adds priors whose name or designation equals the text after normalization", () => {
    const ch = chapter([
      referent("r1", "b1", { text: "NERA" }),
      referent("r2", "b1", { text: "captain  ives", exact: ["p1"] }),
      referent("r3", "b2", { text: "Nera’s" }),
      referent("r4", "b2", { text: "nera" }),
    ]);
    expect(exactPriorsFor(ch, ch.referents[0]!)).toEqual(["p1"]);
    expect(exactPriorsFor(ch, ch.referents[1]!)).toEqual(["p1", "p2"]);
    expect(exactPriorsFor(ch, ch.referents[2]!)).toEqual([]);
    expect(mustCompareFor(ch, "r4")).toEqual(["p1", "r1"]);
  });
});

describe("windowIssues", () => {
  const ch = chapter([
    referent("r1", "b1", { candidates: ["p1", "p2"] }), referent("r2", "b1", { candidates: ["p1"], exact: ["p1"] }),
    referent("r3", "b2", { candidates: ["p2"] }), referent("r4", "b2"),
  ]);
  const windows = [["r1", "r2"], ["r3", "r4"]];

  it("accepts a complete, consistent window", () => {
    const answer = output([decision("r1", ["p1"]), decision("r2", ["r1"])]);
    expect(windowIssues(ch, windows, 0, [], answer)).toEqual([]);
  });

  it("names missing, duplicated and unrequested decisions", () => {
    const issues = windowIssues(ch, windows, 0, [], output([decision("r1"), decision("r1"), decision("r3")]));
    expect(issues.join("\n")).toMatch(/Missing decisions for r2/u);
    expect(issues.join("\n")).toMatch(/More than one decision for r1/u);
    expect(issues.join("\n")).toMatch(/r3 are not requested/u);
  });

  it("refuses a join to two priors and names the legal alternative", () => {
    const issues = windowIssues(ch, windows, 0, [], output([decision("r1", ["p1", "p2"]), decision("r2", [], "unresolved", [{ h: "p1", hm: "Nera", rel: "uncertain" }])]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/is same as p1 \(Nera\) and p2 \(Nera Ives\).*priorDuplicates/u);
  });

  it("refuses a join to a referent decided in a later window", () => {
    const issues = windowIssues(ch, windows, 0, [], output([decision("r1", ["r3"]), decision("r2", ["r1"])]));
    expect(issues.join("\n")).toMatch(/compares r3 \(r3\), which is decided in a later message/u);
  });

  it("refuses an entity that reaches two priors across windows", () => {
    const earlier = [decision("r1", ["p1"]), decision("r2", ["r1"])];
    const issues = windowIssues(ch, windows, 1, earlier, output([decision("r3", ["r1", "p2"]), decision("r4")]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/One entity would be same as p1 \(Nera\) and p2 \(Nera Ives\)/u);
  });

  it("requires a comparison row for every mustCompare handle", () => {
    const missing = windowIssues(ch, windows, 0, [], output([decision("r1"), decision("r2")]));
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatch(/r2 \(r2\) needs a cmp row for p1 \(Nera\)/u);
    const answered = output([decision("r1"), decision("r2", [], "new", [{ h: "p1", hm: "another Nera", rel: "different" }])]);
    expect(windowIssues(ch, windows, 0, [], answered)).toEqual([]);
  });

  it("requires comparing an earlier mention with identical text", () => {
    const repeated = chapter([referent("r1", "b1", { text: "Lord of Storms" }), referent("r2", "b2", { text: "lord of storms" })]);
    const issues = windowIssues(repeated, [["r1", "r2"]], 0, [], output([decision("r1"), decision("r2")]));
    expect(issues[0]).toMatch(/r2 \(lord of storms\) needs a cmp row for r1 \(Lord of Storms\)/u);
  });

  it("rejects comparing the same candidate twice", () => {
    const issues = windowIssues(ch, windows, 0, [], output([decision("r1", ["p1"], "new", [{ h: "p1", hm: "Nera", rel: "different" }]), decision("r2", ["r1"])]));
    expect(issues.join("\n")).toMatch(/compares p1 more than once/u);
  });

  it("refuses a different row that same rows put inside one entity", () => {
    const answer = output([
      decision("r1", ["p1"]),
      decision("r2", ["r1"], "new", [{ h: "p1", hm: "Nera", rel: "different" }]),
    ]);
    const issues = windowIssues(ch, windows, 0, [], answer);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/r2 \(r2\) is marked different from p1 \(Nera\), but same rows put them in one entity/u);
    const earlier = [decision("r1", [], "new", [{ h: "p1", hm: "Nera", rel: "different" }]), decision("r2")];
    expect(windowIssues(ch, windows, 1, earlier, output([decision("r3", ["r1", "r2"]), decision("r4")])))
      .toEqual([]);
    expect(windowIssues(ch, windows, 1, [decision("r1", [], "new", [{ h: "r2", hm: "another", rel: "different" }]), decision("r2")],
      output([decision("r3", ["r1", "r2"]), decision("r4")]))[0]).toMatch(/r1 \(r1\) is marked different from r2 \(r2\)/u);
  });

  it("continues a prior only through a referent it was retrieved for", () => {
    const issues = windowIssues(ch, windows, 1, [decision("r1"), decision("r2")], output([decision("r3"), decision("r4", ["p1"])]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/r4 \(r4\) would continue p1 \(Nera\), but p1 is not among the candidates retrieved/u);
    expect(windowIssues(ch, windows, 1, [decision("r1", ["p1"]), decision("r2")], output([decision("r3"), decision("r4", ["r1"])])))
      .toEqual([]);
  });

  it("parses the documented example shape", () => {
    expect(batchedWindowOutputSchema.safeParse(output([decision("r1", ["p1"])])).success).toBe(true);
    expect(batchedWindowOutputSchema.safeParse({ decisions: [{ ...decision("r1"), cmp: [{ h: "x1", hm: "?", rel: "same" }] }], priorDuplicates: [] }).success).toBe(false);
  });
});

describe("assembly and scoring", () => {
  const ch = chapter([referent("r1", "b1"), referent("r2", "b1"), referent("r3", "b2"), referent("r4", "b2")]);

  it("propagates a prior through referent joins and keeps undecided referents as deferred", () => {
    const prediction = assemblePrediction(ch, [decision("r1", ["p1"]), decision("r2", ["r1"]), decision("r3", [], "unresolved")]);
    expect(prediction.map((row) => [row.r, row.prior, row.status])).toEqual([
      ["r1", "p1", "prior"], ["r2", "p1", "prior"], ["r3", null, "unresolved"], ["r4", null, "deferred"],
    ]);
  });

  it("scores entity-level agreement with the reference", () => {
    const labels = {
      chapter: 5,
      priorEntityIds: { p1: "E1", p2: "E2" },
      referents: {
        r1: { candidateId: "c1", entityId: "E1", designation: null },
        r2: { candidateId: "c2", entityId: "E1", designation: null },
        r3: { candidateId: "c3", entityId: "N1", designation: null },
        r4: { candidateId: "c4", entityId: "N1", designation: null },
      },
      entityNames: { E1: "Nera", N1: "a stranger" },
    };
    const perfect = assemblePrediction(ch, [decision("r1", ["p1"]), decision("r2", ["r1"]), decision("r3"), decision("r4", ["r3"])]);
    expect(scoreChapter(ch, labels, perfect).pairwise.f1).toBe(1);
    const split = assemblePrediction(ch, [decision("r1", ["p1"]), decision("r2", ["p2"]), decision("r3"), decision("r4")]);
    const result = scoreChapter(ch, labels, split);
    expect(result.priorLink.agree).toBe(3);
    expect(result.pairwise.falseNegative).toBe(2);
    expect(result.disagreements.map((row) => row.r)).toEqual(["r2"]);
  });
});

describe("consolidation turn", () => {
  const ch = chapter([
    referent("r1", "b1", { text: "the young officer", candidates: ["p2"] }),
    referent("r2", "b1", { text: "Nera" }),
    referent("r3", "b2", { text: "Leonard" }),
    referent("r4", "b2", { text: "him" }),
  ]);
  const decisions = [decision("r1"), decision("r2", ["p1"]), decision("r3"), decision("r4", ["r3"])];

  it("lists entities from the model's own decisions in source order, with candidates only for new ones", () => {
    const roster = chapterRoster(ch, decisions);
    expect(roster.map((entity) => entity.e)).toEqual(["r1", "r2", "r3"]);
    expect(roster[0]).toEqual({ e: "r1", prior: null, members: [["r1", "the young officer", "meaning of r1"]], candidates: [["p2", "Nera Ives", "person"]] });
    expect(roster[1]).toEqual({ e: "r2", prior: ["p1", "Nera"], members: [["r2", "Nera", "meaning of r2"]] });
    expect(roster[2]!.members.map((member) => member[0])).toEqual(["r3", "r4"]);
  });

  it("appends the roster after every accepted window, the last one re-rendered as history", () => {
    const windows = [["r1", "r2"], ["r3", "r4"]];
    const history = [{ index: 0, content: "{\"a\":1}" }, { index: 1, content: "{\"b\":2}" }];
    const messages = buildConsolidationMessages(ch, windows, history, decisions);
    expect(messages).toHaveLength(7);
    expect(messages.slice(0, 4)).toEqual(buildWindowMessages(ch, windows, 1, history.slice(0, 1)).slice(0, 4));
    expect(Object.keys(JSON.parse(messages[4]!.content))).toEqual(["window", "decide"]);
    expect(messages[5]).toEqual({ role: "assistant", content: "{\"b\":2}" });
    expect(JSON.parse(messages[6]!.content).entities).toHaveLength(3);
  });

  it("validates handles and keeps one prior per entity, counting only same verdicts", () => {
    expect(consolidationIssues(ch, decisions, { checks: [{ a: "r1", b: "r3", why: "same man", rel: "same" }] })).toEqual([]);
    expect(consolidationIssues(ch, decisions, { checks: [{ a: "r9", b: "p7", why: "?", rel: "different" }] })).toHaveLength(2);
    const twoPriors = consolidationIssues(ch, decisions, { checks: [{ a: "r1", b: "p2", why: "x", rel: "same" }, { a: "r1", b: "r2", why: "y", rel: "same" }] });
    expect(twoPriors).toHaveLength(1);
    expect(twoPriors[0]).toMatch(/continue p\d \(Nera( Ives)?\) and p\d/u);
    expect(consolidationIssues(ch, decisions, { checks: [{ a: "r1", b: "p2", why: "x", rel: "same" }, { a: "r1", b: "r2", why: "y", rel: "different" }] })).toEqual([]);
  });

  it("merges only the model's same verdicts, and reads v1 records", () => {
    expect(mergesOf({ checks: [
      { a: "r1", b: "r3", why: "x", rel: "same" },
      { a: "r1", b: "r2", why: "y", rel: "different" },
      { a: "r3", b: "p2", why: "z", rel: "uncertain" },
    ] })).toEqual([{ a: "r1", b: "r3", why: "x", rel: "same" }]);
    expect(mergesOf({ merges: [{ a: "r1", b: "r2" }] })).toEqual([{ a: "r1", b: "r2" }]);
    expect(mergesOf(null)).toEqual([]);
  });

  it("assembles merges into the prediction", () => {
    const merged = assemblePrediction(ch, decisions, [{ a: "r3", b: "r1" }, { a: "r1", b: "p2" }]);
    expect(merged.map((row) => [row.r, row.prior])).toEqual([["r1", "p2"], ["r2", "p1"], ["r3", "p2"], ["r4", "p2"]]);
    expect(assemblePrediction(ch, decisions).map((row) => row.prior)).toEqual([null, "p1", null, null]);
  });
});
