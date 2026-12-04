/**
 * Property tests for deterministic pipeline helpers whose earlier bugs lost or
 * duplicated knowledge: editorial claim dedup (6971506, de2b205), bounded
 * component review (0e5a52e) and the publication duplicate skip (06ac4bd).
 * None of these functions judges language beyond what their own tests already
 * fix; the properties check conservation and order independence.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import { boundReviewComponents, type ReviewComponent } from "./component-review";
import type { ExtractionOutput } from "./contracts";
import { skipByteIdenticalDuplicateClaims } from "./ingest";
import { deduplicateEditorialClaims, deduplicateEditorialClaimsForProse } from "./snapshots";

const runs = { numRuns: 300 };
type EditorialClaim = Parameters<typeof deduplicateEditorialClaims>[0][number];

// ------------------------------------------------------------------ editorial dedup

const STATEMENTS = [
  "Klein Moretti studied history at Khoy University.",
  "Klein Moretti studied history at Khoy University in Tingen.",
  "Benson works as a clerk at an import company.",
  "Melissa attends the technical school.",
  "The revolver holds five bullets.",
];
const editorialClaims = fc.array(fc.record({
  statement: fc.constantFrom(...STATEMENTS),
  contextual: fc.boolean(),
  chapter: fc.integer({ min: 1, max: 2 }),
  status: fc.constantFrom("confirmed", "observed", "claimed"),
}), { minLength: 0, maxLength: 8 }).map((rows) => rows.map((row, index): EditorialClaim => ({
  id: `claim-${index}`, kind: "observation", chapter: row.chapter, statement: row.statement, quote: null,
  status: row.status, importance: "notable", ...(row.contextual ? { contextual: true } : {}),
})));

describe.each([
  ["deduplicateEditorialClaims", deduplicateEditorialClaims],
  ["deduplicateEditorialClaimsForProse", deduplicateEditorialClaimsForProse],
] as const)("%s", (_name, deduplicate) => {
  it("returns a non-empty subset of a non-empty input, without inventing claims", () => {
    fc.assert(fc.property(editorialClaims, (claims) => {
      const unique = deduplicate(claims);
      if (claims.length > 0) expect(unique.length).toBeGreaterThan(0);
      for (const claim of unique) expect(claims).toContain(claim);
      expect(new Set(unique.map((claim) => claim.id)).size).toBe(unique.length);
    }), runs);
  });

  it("is idempotent", () => {
    fc.assert(fc.property(editorialClaims, (claims) => {
      const once = deduplicate(claims);
      expect(deduplicate(once)).toEqual(once);
    }), runs);
  });

  // The de2b205 guard stops a contextual duplicate from REPLACING an owned
  // claim, but an owned claim that arrives after an overlapping contextual one
  // of equal wording length never replaces it, so the owned claim is dropped
  // and the subject loses the claim that grounds its own overview. Minimal
  // counterexample: [contextual "X", owned "X"] -> [contextual "X"]; the
  // reversed order keeps the owned claim. Reachable when callers supply a
  // contextual claim before its owned twin (pageClaims interleaves owned and
  // contextual relationship edges; the prose helpers keep caller order).
  it.fails("KNOWN COUNTEREXAMPLE: keeps an owned claim whenever the input has one, in any order", () => {
    fc.assert(fc.property(editorialClaims, (claims) => {
      const owned = claims.filter((claim) => !claim.contextual);
      if (owned.length === 0) return;
      expect(deduplicate(claims).some((claim) => !claim.contextual)).toBe(true);
    }), { ...runs, examples: [[[
      { id: "claim-0", kind: "observation", chapter: 1, statement: STATEMENTS[0]!, quote: null, status: "confirmed", importance: "notable", contextual: true },
      { id: "claim-1", kind: "observation", chapter: 1, statement: STATEMENTS[0]!, quote: null, status: "confirmed", importance: "notable" },
    ]]] });
  });
});

// ------------------------------------------------------------------ bounded component review

const components = fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 0, maxLength: 5 }).map((sizes) =>
  sizes.map((size, component): ReviewComponent => ({
    handle: `component:${component}`, componentKind: "entity", primaryRef: `new:${component}`, secondaryRef: null,
    candidates: Array.from({ length: size }, (_, index) => ({
      candidateId: `c${component}-${index}`, candidateKind: "entity" as never, blockId: "b1", evidenceQuote: "q",
      primaryRef: `new:${component}`, secondaryRef: null, value: {},
    })),
  })));

describe("boundReviewComponents", () => {
  it("splits only oversized components into ordered, non-empty parts within the bound", () => {
    fc.assert(fc.property(components, fc.integer({ min: 1, max: 40 }), (input, max) => {
      const parts = boundReviewComponents(input, max);
      expect(parts.flatMap((part) => part.candidates.map((candidate) => candidate.candidateId)))
        .toEqual(input.flatMap((component) => component.candidates.map((candidate) => candidate.candidateId)));
      for (const part of parts) {
        expect(part.candidates.length).toBeGreaterThan(0);
        expect(part.candidates.length).toBeLessThanOrEqual(max);
      }
      for (const component of input) {
        const own = parts.filter((part) => part.primaryRef === component.primaryRef);
        if (component.candidates.length <= max) expect(own).toEqual([component]);
        else expect(own).toHaveLength(Math.ceil(component.candidates.length / max));
      }
      expect(new Set(parts.map((part) => part.handle)).size).toBe(parts.length);
    }), runs);
  });

  it("returns the input unchanged when unbounded", () => {
    fc.assert(fc.property(components, (input) => {
      expect(boundReviewComponents(input, null)).toEqual(input);
    }), runs);
  });
});

// ------------------------------------------------------------------ publication duplicate skip

const QUOTES = ["Benson worked late.", "Melissa studied.", "Klein bought a revolver."];
const blockText = QUOTES.join(" ");
const sourceBlock: SourceBlock & { databaseId: string } = {
  id: "block-1", databaseId: "db-block-1", order: 0, kind: "paragraph", text: blockText,
  startCodePoint: 0, endCodePoint: [...blockText].length,
};
const refs = ["receipt:benson", "receipt:melissa", "receipt:klein", "receipt:unbound"];
const refToEntityId = new Map([["receipt:benson", "e-benson"], ["receipt:melissa", "e-melissa"], ["receipt:klein", "e-klein"]]);

const claimOutput = fc.record({
  observations: fc.array(fc.record({
    ref: fc.constantFrom(...refs), text: fc.constantFrom("A fact.", "a fact", "Another fact."), quote: fc.constantFrom(...QUOTES, "missing quote"),
  }), { maxLength: 6 }),
  relationships: fc.array(fc.record({
    subject: fc.constantFrom(...refs), object: fc.constantFrom(...refs), predicate: fc.constantFrom("knows", "employs"),
    text: fc.constantFrom("A fact.", "A link."), quote: fc.constantFrom(...QUOTES),
  }), { maxLength: 4 }),
}).map(({ observations, relationships }): ExtractionOutput => ({
  entities: [], aliases: [], details: [],
  observations: observations.map((row, index) => ({
    candidateId: `observation:${index}`, entityRef: row.ref, readerText: row.text, importance: "notable",
    epistemicStatus: "observed", confidence: 1, blockId: "block-1", evidenceQuote: row.quote,
  })),
  relationships: relationships.map((row, index) => ({
    candidateId: `relationship:${index}`, subjectRef: row.subject, predicate: row.predicate, objectRef: row.object,
    readerText: row.text, importance: "notable", epistemicStatus: "observed", confidence: 1, blockId: "block-1",
    evidenceQuote: row.quote,
  })),
}));

const ids = (output: ExtractionOutput) =>
  [...output.observations, ...output.relationships, ...output.details].map((claim) => claim.candidateId);

describe("skipByteIdenticalDuplicateClaims", () => {
  it("keeps or skips every claim exactly once, keeping an in-order subsequence", () => {
    fc.assert(fc.property(claimOutput, (output) => {
      const result = skipByteIdenticalDuplicateClaims({ output, blocks: [sourceBlock], refToEntityId });
      const kept = ids(result.output);
      const skipped = result.skipped.map((row) => row.skippedCandidateId);
      expect([...kept, ...skipped].sort()).toEqual(ids(output).sort());
      expect(kept).toEqual(ids(output).filter((id) => !skipped.includes(id)));
      for (const row of result.skipped) expect(kept).toContain(row.keptCandidateId);
    }), runs);
  });

  it("never skips a claim whose span or binding cannot be resolved, and is idempotent", () => {
    fc.assert(fc.property(claimOutput, (output) => {
      const result = skipByteIdenticalDuplicateClaims({ output, blocks: [sourceBlock], refToEntityId });
      const skipped = new Set(result.skipped.map((row) => row.skippedCandidateId));
      for (const claim of output.observations) {
        if (claim.evidenceQuote === "missing quote" || claim.entityRef === "receipt:unbound") expect(skipped.has(claim.candidateId)).toBe(false);
      }
      const again = skipByteIdenticalDuplicateClaims({ output: result.output, blocks: [sourceBlock], refToEntityId });
      expect(again.skipped).toEqual([]);
      expect(again.output).toEqual(result.output);
    }), runs);
  });
});
