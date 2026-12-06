/**
 * Property tests for the window-batched identity controller (IDENTITY_BATCHED_WINDOWS).
 *
 * These exercise only deterministic code: window planning, request building,
 * the mechanical window controller (windowIssues) and the mapping of accepted
 * window decisions onto the comparison owner's contracts. Every "model output"
 * here is generated; nothing judges identity. The properties check that code
 * never adds or removes identity beyond the model's own same rows.
 *
 * `it.fails` entries pin counterexamples found by these properties against the
 * current code. They are reported, not fixed (see the commit message and the
 * report this file was written for). When the production code changes, the
 * `it.fails` entry starts failing and should be promoted to a plain `it`.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import type { ResolutionCandidateCard } from "./historian";
import type { ResolutionReviewAssignment } from "./identity-resolution";
import { buildChapterAssignmentReviewItems } from "./identity-review";
import {
  BATCHED_INPUT_FORMAT,
  batchedWindowOutputSchema,
  buildWindowMessages,
  componentsOf,
  maxCmpRows,
  mustCompareFor,
  planWindows,
  priorFromCandidateCard,
  sameOf,
  windowIssues,
  type BatchedDecision,
  type BatchedWindowOutput,
  type FrozenChapter,
  type FrozenReferent,
  type RequestArm,
} from "./identity-batched-core";
import {
  assembleBatchedReview,
  batchedWindowSettings,
  buildBatchedChapterInput,
  signalToReviewHandles,
  toReviewHandles,
} from "./identity-batched-windows";

const runs = { numRuns: 300 };

// ------------------------------------------------------------------ planWindows

function referentsFromBlockSizes(sizes: readonly number[]): FrozenReferent[] {
  let n = 0;
  return sizes.flatMap((size, block) =>
    Array.from({ length: size }, () => {
      n += 1;
      return { r: `r${n}`, text: `t${n}`, kind: "person", b: `b${block + 1}`, quote: `q${n}`, candidates: [], exact: [] };
    }));
}

const blockSizes = fc.array(fc.integer({ min: 1, max: 14 }), { minLength: 0, maxLength: 16 });
const windowBounds = fc.integer({ min: 1, max: 25 }).chain((target) =>
  fc.integer({ min: target, max: target + 15 }).map((max) => ({ target, max })));

describe("planWindows properties", () => {
  it("covers every referent exactly once, in source order, for any target <= max", () => {
    fc.assert(fc.property(blockSizes, windowBounds, (sizes, { target, max }) => {
      const referents = referentsFromBlockSizes(sizes);
      const windows = planWindows(referents, target, max);
      expect(windows.flat()).toEqual(referents.map((referent) => referent.r));
    }), runs);
  });

  it("never emits an empty window or one larger than max", () => {
    fc.assert(fc.property(blockSizes, windowBounds, (sizes, { target, max }) => {
      for (const window of planWindows(referentsFromBlockSizes(sizes), target, max)) {
        expect(window.length).toBeGreaterThan(0);
        expect(window.length).toBeLessThanOrEqual(max);
      }
    }), runs);
  });

  it("gives every window but the last at least target referents", () => {
    fc.assert(fc.property(blockSizes, windowBounds, (sizes, { target, max }) => {
      const windows = planWindows(referentsFromBlockSizes(sizes), target, max);
      for (const window of windows.slice(0, -1)) expect(window.length).toBeGreaterThanOrEqual(target);
    }), runs);
  });

  it("cuts inside a source block only when the window before the cut is full (exactly max)", () => {
    fc.assert(fc.property(blockSizes, windowBounds, (sizes, { target, max }) => {
      const referents = referentsFromBlockSizes(sizes);
      const block = new Map(referents.map((referent) => [referent.r, referent.b]));
      const windows = planWindows(referents, target, max);
      for (let index = 0; index + 1 < windows.length; index += 1) {
        const before = windows[index]!;
        if (block.get(before.at(-1)!) === block.get(windows[index + 1]![0]!)) expect(before).toHaveLength(max);
      }
    }), runs);
  });

  it("is a pure function of the referents (same input, same windows)", () => {
    fc.assert(fc.property(blockSizes, windowBounds, (sizes, { target, max }) => {
      const referents = referentsFromBlockSizes(sizes);
      expect(planWindows(structuredClone(referents), target, max)).toEqual(planWindows(referents, target, max));
    }), runs);
  });

  // Docstring: "cut ... only between source blocks. A single block larger than
  // `max` is cut inside the block so no window exceeds `max`." The loop instead
  // cuts whenever the running window reaches max, so a block that fits in a
  // window (<= max referents) is split when it starts late in a window.
  // Minimal counterexample (production target 20, max 30): blocks of 19 and 12
  // referents -> windows [19 + 11], [1]; the 12-referent block is cut.
  it.fails("KNOWN COUNTEREXAMPLE: cuts inside a block that itself fits within max", () => {
    fc.assert(fc.property(blockSizes, (sizes) => {
      const referents = referentsFromBlockSizes(sizes);
      const block = new Map(referents.map((referent) => [referent.r, referent.b]));
      const blockSize = new Map<string, number>();
      for (const referent of referents) blockSize.set(referent.b, (blockSize.get(referent.b) ?? 0) + 1);
      const windows = planWindows(referents, batchedWindowSettings.windowSize);
      for (let index = 0; index + 1 < windows.length; index += 1) {
        const b = block.get(windows[index]!.at(-1)!)!;
        if (b === block.get(windows[index + 1]![0]!)) expect(blockSize.get(b)!).toBeGreaterThan(30);
      }
    }), { ...runs, examples: [[[19, 12]]] });
  });
});

// ------------------------------------------------------------------ chapter fixtures

const NAMES = ["Klein", "Klein Moretti", "Benson", "the man", "Melissa"] as const;

function card(prior: number, name: string, exactMatch: boolean, extra: Partial<ResolutionCandidateCard> = {}): ResolutionCandidateCard {
  return {
    candidateHandle: `prior:${prior}`,
    name,
    nameKind: "name",
    matchedDesignation: null,
    kind: "person",
    firstKnownChapter: 1,
    claimCount: 2,
    claimChapters: "1-2",
    exactMatch,
    lexicalMatch: exactMatch,
    semanticDistance: 0.25,
    excerpt: `${name} excerpt ${prior}`,
    ...extra,
  };
}

type ChapterSpec = {
  perBlock: number[];
  texts: number[];
  priorNames: number[];
  retrieved: boolean[][];
  distinctions: Array<[number, number, number]>;
};

function buildChapter(spec: ChapterSpec) {
  const blocks: SourceBlock[] = [];
  const assignments: ResolutionReviewAssignment[] = [];
  let n = 0;
  spec.perBlock.forEach((count, blockIndex) => {
    const quotes = Array.from({ length: count }, (_, offset) => `[${n + offset}]`);
    const text = quotes.join(" ");
    blocks.push({
      id: `b${blockIndex + 1}`, order: blockIndex + 1, kind: "paragraph", text,
      startCodePoint: blockIndex * 1000, endCodePoint: blockIndex * 1000 + [...text].length,
    });
    for (const quote of quotes) {
      const name = NAMES[spec.texts[n]!]!;
      const cards = spec.priorNames.flatMap((priorName, prior) =>
        spec.retrieved[n]![prior] ? [card(prior, NAMES[priorName]!, NAMES[priorName] === name)] : []);
      const retrievedHandles = new Set(cards.map((entry) => entry.candidateHandle));
      const distinctions = spec.distinctions
        .filter(([a, b]) => a !== b && retrievedHandles.has(`prior:${a}`) && retrievedHandles.has(`prior:${b}`))
        .map(([a, b, chapter]) => ({
          leftCandidateHandle: `prior:${a}`, rightCandidateHandle: `prior:${b}`, chapter,
          recordId: `record:${a}:${b}`, status: "historical_review_not_binding" as const,
        }));
      assignments.push({
        entity: {
          candidateId: `entity:${String(n).padStart(3, "0")}`, ref: `new:${n}`, preferredName: name,
          kind: "person", nameKind: "name", blockId: `b${blockIndex + 1}`, evidenceQuote: quote,
        },
        context: text,
        priorCandidateSetId: `set:${n}`,
        priorCandidates: cards,
        ...(distinctions.length ? { reviewedDistinctions: distinctions } : {}),
        initialDecision: { referentId: `entity:${n}`, decision: "unresolved", candidateHandle: null, designationKind: null },
        initialTarget: null,
        initialPriorReference: null,
      });
      n += 1;
    }
  });
  return { blocks, assignments };
}

/** Shared prior handles keyed by the stored prior (here: its candidate handle). */
const sharedPrior = (_set: string, handle: string) => `p${handle.slice("prior:".length)}`;

const chapterSpec = fc.record({
  perBlock: fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 1, maxLength: 5 }),
  priorCount: fc.integer({ min: 0, max: 4 }),
}).chain(({ perBlock, priorCount }) => {
  const total = perBlock.reduce((sum, value) => sum + value, 0);
  return fc.record({
    perBlock: fc.constant(perBlock),
    texts: fc.array(fc.integer({ min: 0, max: NAMES.length - 1 }), { minLength: total, maxLength: total }),
    priorNames: fc.array(fc.integer({ min: 0, max: NAMES.length - 1 }), { minLength: priorCount, maxLength: priorCount }),
    retrieved: fc.array(fc.array(fc.boolean(), { minLength: priorCount, maxLength: priorCount }), { minLength: total, maxLength: total }),
    distinctions: fc.array(fc.tuple(fc.nat(Math.max(0, priorCount - 1)), fc.nat(Math.max(0, priorCount - 1)), fc.integer({ min: 1, max: 4 })), { maxLength: 3 }),
  });
});

/** The answer that joins nothing: every mustCompare row uncertain, ifNoPrior new. */
function conservativeOutput(chapter: FrozenChapter, window: readonly string[]): BatchedWindowOutput {
  return {
    decisions: window.map((r) => ({
      r, m: `meaning of ${r}`,
      cmp: mustCompareFor(chapter, r).map((h) => ({ h, hm: `meaning of ${h}`, rel: "uncertain" as const })),
      ifNoPrior: "new" as const, dk: null, dt: null,
    })),
    priorDuplicates: [],
  };
}

const accepts = (chapter: FrozenChapter, windows: string[][], index: number, accepted: BatchedDecision[], output: BatchedWindowOutput) =>
  batchedWindowOutputSchema.safeParse(output).success && windowIssues(chapter, windows, index, accepted, output).length === 0;

// ------------------------------------------------------------------ controller soundness

describe("batched controller soundness", () => {
  it("assembles every sequence of controller-accepted windows into exactly the closure of the model's same rows", () => {
    fc.assert(fc.property(chapterSpec, fc.integer({ min: 1, max: 5 }), fc.integer({ min: 0, max: 4 }), fc.gen(), (spec, target, slack, g) => {
      const { blocks, assignments } = buildChapter(spec);
      const items = buildChapterAssignmentReviewItems(assignments, blocks, sharedPrior);
      const binding = buildBatchedChapterInput({ chapter: 3, blocks, items });
      const { chapter } = binding;
      const windows = planWindows(chapter.referents, target, target + slack);
      const accepted: BatchedDecision[] = [];
      const priors = chapter.priors.map((prior) => prior.p);
      const rel = fc.constantFrom("same" as const, "different" as const, "uncertain" as const);

      for (const [index, window] of windows.entries()) {
        const earlier = windows.slice(0, index).flat();
        let chosen: BatchedWindowOutput | null = null;
        for (let attempt = 0; attempt < 3 && !chosen; attempt += 1) {
          const output: BatchedWindowOutput = {
            decisions: window.map((r) => {
              const legal = [...earlier, ...window.filter((other) => other !== r), ...priors];
              const picked = new Set([
                ...g(fc.subarray, legal, { maxLength: Math.min(4, legal.length) }),
                ...mustCompareFor(chapter, r).filter(() => g(fc.integer, { min: 0, max: 9 }) > 0),
              ]);
              return {
                r, m: `meaning of ${r}`,
                cmp: [...picked].map((h) => ({ h, hm: `meaning of ${h}`, rel: g(() => rel) })),
                ifNoPrior: g(fc.constantFrom, "new" as const, "unresolved" as const),
                dk: null, dt: null,
              };
            }),
            priorDuplicates: priors.length >= 2 && g(fc.boolean)
              ? [{ priors: g(fc.shuffledSubarray, priors, { minLength: 2, maxLength: 2 }) as [string, string], via: window[0]!, why: "duplicates" }]
              : [],
          };
          if (accepts(chapter, windows, index, accepted, output)) chosen = output;
        }
        // Liveness: the non-joining answer is always acceptable (mustCompare is
        // capped at the cmp row limit; see the liveness block below).
        if (!chosen) {
          chosen = conservativeOutput(chapter, window);
          expect(windowIssues(chapter, windows, index, accepted, chosen)).toEqual([]);
          expect(batchedWindowOutputSchema.safeParse(chosen).success).toBe(true);
        }
        accepted.push(...chosen.decisions);
        for (const signal of chosen.priorDuplicates) {
          const mapped = signalToReviewHandles(signal, binding);
          expect(mapped).not.toBeNull();
          expect(mapped!.priorHandles[0]).not.toBe(mapped!.priorHandles[1]);
        }
      }

      const decisions = accepted.map((decision) => toReviewHandles(decision, binding));
      const assembled = assembleBatchedReview({ items, blocks, decisions });
      expect(assembled.decisions.map((decision) => decision.referentHandle)).toEqual(items.map((item) => item.handle));
      expect(assembled.acceptedComparisons.map((record) => record.referentHandle)).toEqual(items.map((item) => item.handle));

      const final = new Map(assembled.decisions.map((decision) => [decision.referentHandle, decision]));
      const entityOf = (handle: string): string => {
        const decision = final.get(handle)!;
        if (decision.decision === "unresolved") return `unresolved:${handle}`;
        if (decision.decision === "new") return `new:${handle}`;
        const target = decision.targetHandle!;
        if (target.startsWith("p")) return `prior:${target}`;
        const anchor = final.get(target)!;
        // One hop: members point at their anchor, the anchor at its prior or nothing.
        expect(anchor.decision === "new" || anchor.targetHandle?.startsWith("p")).toBe(true);
        return entityOf(target);
      };
      const uf = componentsOf(decisions);
      for (const left of items) {
        for (const right of items) {
          const joined = uf.find(left.handle) === uf.find(right.handle);
          const leftDecision = final.get(left.handle)!;
          if (leftDecision.decision === "unresolved") {
            if (joined) expect(final.get(right.handle)!.decision).toBe("unresolved");
            continue;
          }
          if (final.get(right.handle)!.decision === "unresolved") continue;
          expect(entityOf(left.handle) === entityOf(right.handle)).toBe(joined);
        }
      }
      for (const decision of decisions) {
        const subject = final.get(decision.r)!;
        if (subject.decision === "unresolved") continue;
        for (const row of decision.cmp) {
          const candidate = row.h.startsWith("p") ? `prior:${row.h}` : final.get(row.h)!.decision === "unresolved" ? null : entityOf(row.h);
          if (candidate === null) continue;
          if (row.rel === "same") expect(entityOf(decision.r)).toBe(candidate);
          if (row.rel === "different") expect(entityOf(decision.r)).not.toBe(candidate);
        }
      }
      for (const [record, decision] of assembled.acceptedComparisons.map((entry, index) => [entry, decisions.find((d) => d.r === items[index]!.handle)!] as const)) {
        expect(record.comparisons.map((row) => row.candidateHandle)).toEqual(decision.cmp.map((row) => row.h));
        expect(record.candidateBindings.map((row) => row.candidateHandle)).toEqual(decision.cmp.map((row) => row.h));
      }
      // Same rows are the only joins: no two referents share a component
      // without a path of the model's same rows (componentsOf is that closure).
      for (const decision of decisions) for (const handle of sameOf(decision)) expect(uf.find(handle)).toBe(uf.find(decision.r));
    }), { numRuns: 250 });
  });

  // mustCompare lists earlier referents with identical normalized text (exact
  // string equality), each needing its own cmp row unless already in the
  // referent's entity, while the window schema caps cmp at 16 rows. Uncapped,
  // 17 earlier identical-text referents that are not one entity left no
  // acceptable non-joining answer: the 18th mention had to be marked same as
  // an earlier one (code-forced identity) or the window exhausted its repairs
  // and the chapter failed closed. Minimal counterexample: 18 referents with
  // the same text ("the man") in one window. Observed scale: run e's frozen
  // Chapters 1-8 inputs have up to 39 identical-text referents (one protagonist
  // name, coreferent, so the forced join happened to be right).
  const sameTextChapter = (count: number): FrozenChapter => {
    const referents = Array.from({ length: count }, (_, index): FrozenReferent => ({
      r: `r${index + 1}`, text: "the man", kind: "person", b: `b${index + 1}`, quote: "the man", candidates: [], exact: [],
    }));
    return {
      format: BATCHED_INPUT_FORMAT, chapter: 3,
      source: referents.map((referent) => ({ b: referent.b, text: "the man" })),
      priors: [], distinctions: [], referents,
    };
  };
  const conservativeRun = (chapter: FrozenChapter, arm: RequestArm) => {
    const windows = planWindows(chapter.referents, batchedWindowSettings.windowSize);
    const accepted: BatchedDecision[] = [];
    for (const [index, window] of windows.entries()) {
      const output: BatchedWindowOutput = {
        decisions: window.map((r) => ({
          r, m: `meaning of ${r}`,
          cmp: mustCompareFor(chapter, r, arm).map((h) => ({ h, hm: `meaning of ${h}`, rel: "uncertain" as const })),
          ifNoPrior: "new" as const, dk: null, dt: null,
        })),
        priorDuplicates: [],
      };
      if (!batchedWindowOutputSchema.safeParse(output).success || windowIssues(chapter, windows, index, accepted, output, arm).length) return false;
      accepted.push(...output.decisions);
    }
    return true;
  };
  it("a non-joining answer is always acceptable", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 40 }), (count) => {
      expect(conservativeRun(sameTextChapter(count), {})).toBe(true);
    }), runs);
  });
  it("keeps the nearest earlier identical mentions at the cap and changes nothing below it", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 40 }), (count) => {
      const chapter = sameTextChapter(count);
      for (const referent of chapter.referents) {
        const capped = mustCompareFor(chapter, referent.r);
        const full = mustCompareFor(chapter, referent.r, { uncappedMustCompare: true });
        expect(capped.length).toBeLessThanOrEqual(maxCmpRows);
        if (full.length <= maxCmpRows) expect(capped).toEqual(full);
        else expect(capped).toEqual(full.slice(-maxCmpRows));
      }
    }), runs);
  });
  it("IDENTITY_MUST_COMPARE_CAP=0 restores the former unanswerable case", () => {
    expect(conservativeRun(sameTextChapter(17), { uncappedMustCompare: true })).toBe(true);
    expect(conservativeRun(sameTextChapter(18), { uncappedMustCompare: true })).toBe(false);
  });

  // The request and the controller each compute mustCompare, and 9d7a0f6 had
  // to thread the request arm through both. If they disagree the model is
  // asked for one list and validated against another: either an answer that
  // covers the request is refused (repairs, then a closed chapter), or a row
  // the request demands is silently optional. Invariant over every arm: the
  // controller demands a row for exactly the handles the request lists.
  it("demands a cmp row for exactly the handles the request lists, under every request arm", () => {
    const arms: RequestArm[] = [
      {}, { uncappedMustCompare: true }, { decidedList: true }, { decidedList: true, uncappedMustCompare: true },
    ];
    fc.assert(fc.property(fc.integer({ min: 1, max: 40 }), fc.constantFrom(...arms), (count, arm) => {
      const chapter = sameTextChapter(count);
      const windows = planWindows(chapter.referents, batchedWindowSettings.windowSize);
      const accepted: BatchedDecision[] = [];
      for (const [index, window] of windows.entries()) {
        const request = JSON.parse(buildWindowMessages(chapter, windows, index, [], arm).at(-1)!.content) as {
          decide: Array<{ r: string; mustCompare: string[] }>;
        };
        const listed = new Map(request.decide.map((entry) => [entry.r, entry.mustCompare]));
        const answer = (omit?: { r: string; h: string }): BatchedWindowOutput => ({
          decisions: window.map((r) => ({
            r, m: `meaning of ${r}`,
            cmp: listed.get(r)!
              .filter((h) => !(omit?.r === r && omit.h === h))
              .map((h) => ({ h, hm: `meaning of ${h}`, rel: "uncertain" as const })),
            ifNoPrior: "new" as const, dk: null, dt: null,
          })),
          priorDuplicates: [],
        });
        expect(windowIssues(chapter, windows, index, accepted, answer(), arm)).toEqual([]);
        for (const r of window) {
          for (const h of listed.get(r)!) {
            const issues = windowIssues(chapter, windows, index, accepted, answer({ r, h }), arm);
            expect(issues.some((issue) => issue.split("needs a cmp row for")[1]?.includes(`${h} (`))).toBe(true);
          }
        }
        accepted.push(...answer().decisions);
      }
    }), { numRuns: 60, examples: [[18, { uncappedMustCompare: true }]] });
    // Each run builds and validates a full 40-referent window: about 1 s alone,
    // 7 s when the whole suite runs beside a GPU job.
  }, 30_000);
});

// 050da0e: run e stopped in Chapter 8 after four identical 8,192-token budget
// stops on a 21-referent window. Measured window output reaches ~390 tokens
// per referent (mostly cmp rows). The ceiling must fit the largest window the
// production planner can emit at that rate, so a first attempt can succeed
// (AGENTS.md: size bounded output ceilings for a successful first attempt).
describe("window output ceiling", () => {
  const measuredMaxOutputTokensPerReferent = 390;
  it("fits every window the production planner emits at the measured per-referent output", () => {
    fc.assert(fc.property(blockSizes, (sizes) => {
      for (const window of planWindows(referentsFromBlockSizes(sizes), batchedWindowSettings.windowSize)) {
        expect(window.length * measuredMaxOutputTokensPerReferent).toBeLessThanOrEqual(batchedWindowSettings.numPredict);
      }
    }), { ...runs, examples: [[[19, 12]]] });
  });
});

// ------------------------------------------------------------------ request determinism

/** Rebuilds plain objects with a different key insertion order (as jsonb or a cache could). */
function reorderKeys<T>(value: T, order: "reverse" | "alphabetical"): T {
  if (Array.isArray(value)) return value.map((entry) => reorderKeys(entry, order)) as T;
  if (value && typeof value === "object" && !(value instanceof Map)) {
    const entries = Object.entries(value as Record<string, unknown>);
    const sorted = order === "reverse" ? entries.reverse() : entries.sort(([a], [b]) => a.localeCompare(b));
    return Object.fromEntries(sorted.map(([key, entry]) => [key, reorderKeys(entry, order)])) as T;
  }
  return value;
}

function allRequests(blocks: SourceBlock[], assignments: ResolutionReviewAssignment[]) {
  const items = buildChapterAssignmentReviewItems(assignments, blocks, sharedPrior);
  const { chapter } = buildBatchedChapterInput({ chapter: 3, blocks, items });
  const windows = planWindows(chapter.referents, 3, 5);
  return windows.map((_, index) => JSON.stringify(buildWindowMessages(chapter, windows, index,
    windows.slice(0, index).map((__, turn) => ({ index: turn, content: `{"turn":${turn}}` })))));
}

describe("batched request determinism", () => {
  it("renders byte-identical requests whatever the order the review assignments arrive in", () => {
    fc.assert(fc.property(chapterSpec, fc.gen(), (spec, g) => {
      const { blocks, assignments } = buildChapter(spec);
      const shuffled = g(fc.shuffledSubarray, assignments, { minLength: assignments.length, maxLength: assignments.length });
      expect(allRequests(blocks, shuffled)).toEqual(allRequests(blocks, assignments));
    }), runs);
  });

  it("renders byte-identical requests whatever the key order of the stored records", () => {
    fc.assert(fc.property(chapterSpec, fc.constantFrom("reverse" as const, "alphabetical" as const), (spec, order) => {
      const { blocks, assignments } = buildChapter(spec);
      const withHistory = assignments.map((assignment) => ({
        ...assignment,
        priorCandidates: assignment.priorCandidates.map((entry) => ({
          ...entry,
          reviewedIdentityContext: {
            availability: "recorded" as const, occurrenceCount: 2, historyScope: "origin_and_latest_only" as const,
            origin: { recordId: "a", chapter: 1, occurrenceText: entry.name, reviewedMeaning: "origin", sourceBlockDatabaseId: "x", exactTextHash: "h" },
            latest: { recordId: "b", chapter: 2, occurrenceText: entry.name, reviewedMeaning: "latest", sourceBlockDatabaseId: "y", exactTextHash: "i" },
          },
        })),
      }));
      expect(allRequests(blocks, reorderKeys(withHistory, order))).toEqual(allRequests(blocks, withHistory));
    }), runs);
  });

  it("extends the previous window's request, changing only its last message (prefix-cache reuse)", () => {
    fc.assert(fc.property(chapterSpec, (spec) => {
      const { blocks, assignments } = buildChapter(spec);
      const items = buildChapterAssignmentReviewItems(assignments, blocks, sharedPrior);
      const { chapter } = buildBatchedChapterInput({ chapter: 3, blocks, items });
      const windows = planWindows(chapter.referents, 2, 3);
      const history = windows.map((_, index) => ({ index, content: `{"turn":${index}}` }));
      for (let index = 0; index + 1 < windows.length; index += 1) {
        const current = buildWindowMessages(chapter, windows, index, history.slice(0, index));
        const next = buildWindowMessages(chapter, windows, index + 1, history.slice(0, index + 1));
        expect(next.slice(0, current.length - 1)).toEqual(current.slice(0, -1));
        expect(next).toHaveLength(current.length + 2);
      }
    }), runs);
  });

  it("maps duplicate signals only through the handle bijection, never guessing", () => {
    fc.assert(fc.property(chapterSpec, fc.gen(), (spec, g) => {
      const { blocks, assignments } = buildChapter(spec);
      const items = buildChapterAssignmentReviewItems(assignments, blocks, sharedPrior);
      const binding = buildBatchedChapterInput({ chapter: 3, blocks, items });
      const via = `r${g(fc.integer, { min: 0, max: items.length + 2 })}`;
      const priors = [0, 1].map(() => `p${g(fc.integer, { min: 0, max: binding.chapter.priors.length + 2 })}`) as [string, string];
      const mapped = signalToReviewHandles({ via, priors, why: "duplicates" }, binding);
      const known = binding.itemByReferent.has(via) && priors.every((p) => binding.reviewPriorByWindowPrior.has(p));
      expect(mapped !== null).toBe(known);
      if (mapped) {
        expect(mapped.referentHandle).toBe(binding.itemByReferent.get(via)!.handle);
        expect(mapped.priorHandles).toEqual(priors.map((p) => binding.reviewPriorByWindowPrior.get(p)));
      }
    }), runs);
  });
});

// ------------------------------------------------------------------ prior cards

const historianCard = fc.record({
  name: fc.string({ minLength: 1, maxLength: 12 }),
  claimCount: fc.integer({ min: 1, max: 40 }),
  from: fc.integer({ min: 1, max: 30 }),
  span: fc.integer({ min: 0, max: 5 }),
}).map(({ name, claimCount, from, span }) => card(0, name, false, {
  claimCount,
  // The historian's own format (historian.ts candidateSalience): "3-8" or "19".
  claimChapters: span === 0 ? `${from}` : `${from}-${from + span}`,
}));

describe("priorFromCandidateCard", () => {
  it("renders the same prior card whatever the key order of the stored candidate card", () => {
    fc.assert(fc.property(historianCard, fc.constantFrom("reverse" as const, "alphabetical" as const), (entry, order) => {
      const reordered = reorderKeys(entry, order);
      expect(JSON.stringify(priorFromCandidateCard("p1", reordered as never)))
        .toBe(JSON.stringify(priorFromCandidateCard("p1", entry as never)));
    }), runs);
  });

  // "Copying only": the historian emits claimChapters as a string span
  // ("3-8"), but the card copier accepts only arrays, so every live and frozen
  // window prior card shows claimChapters: null. Frozen Chapters 1-21 inputs:
  // 1,367 of 1,964 prior cards have claimCount > 0, none has claimChapters.
  // Offline and live paths agree (both null), so validated runs are faithful;
  // the field is silently dead.
  it.fails("KNOWN COUNTEREXAMPLE: keeps a historian card's claim chapter span", () => {
    fc.assert(fc.property(historianCard, (entry) => {
      expect(priorFromCandidateCard("p1", entry as never).claimChapters).not.toBeNull();
    }), runs);
  });
});
