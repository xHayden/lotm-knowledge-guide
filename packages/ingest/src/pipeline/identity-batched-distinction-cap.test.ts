import { describe, expect, it } from "vitest";
import {
  BATCHED_INPUT_FORMAT,
  buildWindowMessages,
  chapterDistinctions,
  maxWindowDistinctions,
  planWindows,
  windowDistinctionsFor,
  windowPriorsFor,
  type FrozenChapter,
  type FrozenDistinction,
  type FrozenPrior,
  type FrozenReferent,
} from "./identity-batched-core";
import { batchedWindowSettings, identityBatchedRequestArm } from "./identity-batched-windows";
import { identityReviewTestConfig } from "./identity-review-test-support";

// IDENTITY_WINDOW_DISTINCTION_CAP (default off). All content is invented.

const prior = (p: string, name = `Prior ${p}`): FrozenPrior => ({
  p, name, kind: "person", nameKind: "name", firstChapter: 1, claimCount: 1, claimChapters: [1],
  designations: [], excerpts: [], history: null,
});
const referent = (r: string, b: string, candidates: string[], text = `mention ${r}`): FrozenReferent => ({
  r, text, kind: "person", b, quote: text, candidates, exact: [],
});
const chapterOf = (priors: FrozenPrior[], referents: FrozenReferent[], distinctions: FrozenDistinction[]): FrozenChapter => ({
  format: BATCHED_INPUT_FORMAT,
  chapter: 900,
  source: [...new Set(referents.map((item) => item.b))].map((b) => ({ b, text: `text of ${b}` })),
  priors,
  distinctions,
  referents,
});
const shownOf = (chapter: FrozenChapter, window: readonly string[]) =>
  new Set(windowPriorsFor(chapter, window).map((item) => item.p));
const windowRows = (chapter: FrozenChapter, windows: string[][], index: number, arm = {}) =>
  JSON.parse(buildWindowMessages(chapter, windows, index, [], arm).at(-1)!.content).priorDistinctions as Array<[string, string, number]>;
const isSubsequence = <T>(part: readonly T[], whole: readonly T[]) => {
  let at = 0;
  for (const item of whole) if (at < part.length && part[at] === item) at += 1;
  return at === part.length;
};

/**
 * One window whose referents retrieve priors in small groups. Referent i
 * retrieves group i (p{i}a..p{i}h), so a pair inside one group is co-retrieved
 * by one referent; pairs across groups are both shown but retrieved by
 * different referents. The first referent's text equals two priors' names.
 */
function wideWindow(groups: number) {
  const letters = "abcdefgh".split("");
  const priors: FrozenPrior[] = [];
  const referents: FrozenReferent[] = [];
  for (let i = 0; i < groups; i += 1) {
    const handles = letters.map((letter) => `p${i}${letter}`);
    priors.push(...handles.map((handle) => prior(handle, i === 0 && handle.endsWith("a") || handle === "p0b" ? "Lantern Keeper" : undefined)));
    referents.push(referent(`r${i + 1}`, "b1", handles, i === 0 ? "Lantern Keeper" : undefined));
  }
  const links: FrozenDistinction[] = [];
  const all = priors.map((item) => item.p);
  // Every pair of shown priors distinguished: the saturated worst case. Later
  // chapters first in the chapter order, so chapter order is not group order.
  for (let i = 0; i < all.length; i += 1) for (let j = i + 1; j < all.length; j += 1) {
    links.push({ a: all[i]!, b: all[j]!, ch: 1 + ((i * 31 + j * 17) % 400) });
  }
  return chapterOf(priors, referents, chapterDistinctions(links));
}

describe("window distinction cap", () => {
  it("changes nothing at or below the cap, with or without the arm", () => {
    const priors = ["p1", "p2", "p3", "p4"].map((p) => prior(p));
    const referents = [referent("r1", "b1", ["p1", "p2"]), referent("r2", "b1", ["p3", "p4"])];
    const distinctions = chapterDistinctions([
      { a: "p1", b: "p2", ch: 3 }, { a: "p1", b: "p3", ch: 7 }, { a: "p2", b: "p4", ch: 5 },
    ]);
    const chapter = chapterOf(priors, referents, distinctions);
    const windows = [["r1", "r2"]];
    const plain = buildWindowMessages(chapter, windows, 0, [], { decidedList: true });
    const capped = buildWindowMessages(chapter, windows, 0, [], { decidedList: true, distinctionCap: true });
    expect(JSON.stringify(capped)).toBe(JSON.stringify(plain));
    expect(JSON.parse(plain.at(-1)!.content).priorDistinctions).toEqual([["p1", "p3", 7], ["p2", "p4", 5], ["p1", "p2", 3]]);
  });

  it("binds only past the cap: exactly the cap is unchanged, one more drops one row", () => {
    const wide = wideWindow(3); // 276 rows
    const window = wide.referents.map((item) => item.r);
    const at = { ...wide, distinctions: wide.distinctions.slice(0, maxWindowDistinctions) };
    const shown = shownOf(at, window);
    expect(windowDistinctionsFor(at, window, shown, { distinctionCap: true })).toEqual(at.distinctions);
    const over = { ...wide, distinctions: wide.distinctions.slice(0, maxWindowDistinctions + 1) };
    const kept = windowDistinctionsFor(over, window, shown, { distinctionCap: true });
    expect(kept).toHaveLength(maxWindowDistinctions);
    const group = (p: string) => p.slice(1, -1);
    const dropped = over.distinctions.filter((row) => !kept.includes(row));
    // The one dropped row is the last cross-referent row in chapter order.
    expect(dropped).toEqual([over.distinctions.filter((row) => group(row.a) !== group(row.b)).at(-1)]);
  });

  it("keeps namesakes, then rows among one referent's own priors, then the rest, rendered in chapter order", () => {
    const chapter = wideWindow(6); // 48 shown priors, 1,128 rows
    const window = chapter.referents.map((item) => item.r);
    const shown = shownOf(chapter, window);
    const all = windowDistinctionsFor(chapter, window, shown);
    const kept = windowDistinctionsFor(chapter, window, shown, { distinctionCap: true });
    expect(all).toHaveLength(48 * 47 / 2);
    expect(kept).toHaveLength(maxWindowDistinctions);
    expect(isSubsequence(kept, all)).toBe(true);
    const group = (p: string) => p.slice(1, -1);
    const withinGroup = all.filter((row) => group(row.a) === group(row.b));
    // The namesake pair (both priors named like r1's text) is kept first.
    expect(kept.some((row) => [row.a, row.b].sort().join() === "p0a,p0b")).toBe(true);
    // 6 groups x 28 within-group pairs = 168 > 128: the cap is spent on them in
    // chapter order, and no cross-group row is shown.
    expect(withinGroup).toHaveLength(168);
    expect(kept.every((row) => group(row.a) === group(row.b))).toBe(true);
    const namesake = withinGroup.filter((row) => [row.a, row.b].sort().join() === "p0a,p0b");
    expect(kept).toEqual(all.filter((row) => [...namesake, ...withinGroup.filter((r) => !namesake.includes(r))]
      .slice(0, maxWindowDistinctions).includes(row)));
  });

  it("fills the remaining room with cross-referent rows in chapter order", () => {
    const chapter = wideWindow(3); // 3 x 28 = 84 within-group rows, 276 in all
    const window = chapter.referents.map((item) => item.r);
    const shown = shownOf(chapter, window);
    const all = windowDistinctionsFor(chapter, window, shown);
    const kept = windowDistinctionsFor(chapter, window, shown, { distinctionCap: true });
    const group = (p: string) => p.slice(1, -1);
    const within = all.filter((row) => group(row.a) === group(row.b));
    const cross = all.filter((row) => group(row.a) !== group(row.b));
    expect(kept).toHaveLength(maxWindowDistinctions);
    expect(within.every((row) => kept.includes(row))).toBe(true);
    expect(kept.filter((row) => group(row.a) !== group(row.b))).toEqual(cross.slice(0, maxWindowDistinctions - within.length));
  });

  it("is off by default: the arm, not the row count, turns it on", () => {
    const chapter = wideWindow(6);
    const windows = [chapter.referents.map((item) => item.r)];
    expect(windowRows(chapter, windows, 0)).toHaveLength(1128);
    expect(windowRows(chapter, windows, 0, { decidedList: true })).toHaveLength(1128);
    expect(windowRows(chapter, windows, 0, { decidedList: true, distinctionCap: true })).toHaveLength(maxWindowDistinctions);
  });

  it("maps IDENTITY_WINDOW_DISTINCTION_CAP=1 onto every request arm, and unset or 0 onto none", () => {
    for (const request of [undefined, "full", "decided", "compact"] as const) {
      for (const mustCompare of [undefined, "0"] as const) {
        const config = { ...identityReviewTestConfig, IDENTITY_BATCHED_REQUEST: request, IDENTITY_MUST_COMPARE_CAP: mustCompare };
        const base = identityBatchedRequestArm(config);
        expect(base.distinctionCap).toBeUndefined();
        expect(identityBatchedRequestArm({ ...config, IDENTITY_WINDOW_DISTINCTION_CAP: "0" })).toEqual(base);
        expect(identityBatchedRequestArm({ ...config, IDENTITY_WINDOW_DISTINCTION_CAP: "1" })).toEqual({ ...base, distinctionCap: true });
      }
    }
  });
});

// Deterministic generator (xorshift32): invented content only.
function generator(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state / 0x1_0000_0000;
  };
}

/**
 * A chapter of `referentCount` referents against an invented registry of
 * `registrySize` priors. Each referent retrieves 8 priors: a few recurring
 * ones (a protagonist and companions) plus a scene-local neighbourhood, as
 * real retrieval does. Every co-retrieved pair is distinguished, the
 * saturated worst case of the ledger; the historian could record no more.
 */
function syntheticChapter(registrySize: number, referentCount: number, seed: number) {
  const random = generator(seed);
  const pick = (limit: number) => Math.floor(random() * limit);
  const recurring = Math.min(12, registrySize);
  const used = new Map<number, FrozenPrior>();
  const handleOf = (id: number) => {
    if (!used.has(id)) used.set(id, prior(`p${used.size + 1}`, `Registry entity ${id}`));
    return used.get(id)!.p;
  };
  const referents: FrozenReferent[] = [];
  const links: FrozenDistinction[] = [];
  for (let index = 0; index < referentCount; index += 1) {
    const scene = Math.floor(index / 9); // a new scene about every 9 referents
    const center = (scene * 7919 + seed) % registrySize;
    const ids = new Set<number>();
    while (ids.size < 3) ids.add(pick(recurring));
    while (ids.size < 8) ids.add((center + pick(Math.max(1, Math.floor(registrySize / 40)))) % registrySize);
    const candidates = [...ids].map(handleOf);
    referents.push(referent(`r${index + 1}`, `b${scene + 1}`, candidates));
    for (let i = 0; i < candidates.length; i += 1) for (let j = i + 1; j < candidates.length; j += 1) {
      links.push({ a: candidates[i]!, b: candidates[j]!, ch: 1 + pick(1400) });
    }
  }
  return chapterOf([...used.values()], referents, chapterDistinctions(links));
}

describe("window distinction cap at an invented book-scale registry", () => {
  it("bounds every window at the cap while the uncapped list grows with the registry", () => {
    const meanUncapped: number[] = [];
    for (const registrySize of [400, 4_000, 40_000]) {
      const chapter = syntheticChapter(registrySize, 180, 17);
      const windows = planWindows(chapter.referents, batchedWindowSettings.windowSize);
      let total = 0;
      for (const [index, window] of windows.entries()) {
        const shown = shownOf(chapter, window);
        const all = windowDistinctionsFor(chapter, window, shown);
        const kept = windowDistinctionsFor(chapter, window, shown, { distinctionCap: true });
        total += all.length;
        // The structural ceiling without the cap: pairs among shown priors,
        // and at most C(8,2) = 28 per chapter referent.
        expect(all.length).toBeLessThanOrEqual(Math.min(shown.size * (shown.size - 1) / 2, 28 * chapter.referents.length));
        expect(kept.length).toBe(Math.min(all.length, maxWindowDistinctions));
        expect(isSubsequence(kept, all)).toBe(true);
        // What the request carries is exactly that selection.
        expect(windowRows(chapter, windows, index, { decidedList: true, distinctionCap: true }))
          .toEqual(kept.map((row) => [row.a, row.b, row.ch]));
        // No row outside every decided referent's own priors is kept while
        // one inside them is dropped.
        const byHandle = new Map(chapter.referents.map((item) => [item.r, item]));
        const own = (row: FrozenDistinction) => window.some((r) => {
          const candidates = byHandle.get(r)!.candidates;
          return candidates.includes(row.a) && candidates.includes(row.b);
        });
        const dropped = all.filter((row) => !kept.includes(row));
        if (dropped.some(own)) expect(kept.every(own)).toBe(true);
      }
      meanUncapped.push(total / windows.length);
    }
    // More distinct priors per window as the registry grows; the uncapped rows
    // pass the cap, the capped rows never do.
    expect(meanUncapped[0]!).toBeLessThan(meanUncapped[2]!);
    expect(meanUncapped[2]!).toBeGreaterThan(maxWindowDistinctions);
  });
});
