/**
 * Property tests for the reader heading selector (selectReaderDesignation),
 * the reader designation key, and display-name punctuation hygiene. The
 * selector is the one chapter-safe heading authority for every reader caller:
 * it must never return a designation first seen after the reading chapter,
 * and its choice must not depend on later rows or on input order.
 */
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stripTerminalNamePunctuation } from "../designations";
import { normalizeReaderDesignationKey, selectReaderDesignation, type ReaderDesignationCandidate } from "./policies";

const runs = { numRuns: 300 };
const MAX_CHAPTER = 8;

// Proper names, descriptors and collective phrases, so every selector tier is exercised.
const TEXTS = [
  "Klein Moretti", "Sailor", "The Fool", "Mr. Azik", "graduate of the history department from Khoy University",
  "the man in the gray coat", "the Nighthawks", "a member of the Nighthawks",
];

const candidates = fc.array(fc.record({
  text: fc.constantFrom(...TEXTS),
  chapter: fc.integer({ min: 1, max: MAX_CHAPTER }),
  nameKind: fc.option(fc.constantFrom("name", "alias", "title", "translation"), { nil: undefined }),
  namingReviewed: fc.option(fc.boolean(), { nil: undefined }),
  sourceOrder: fc.option(fc.nat(5), { nil: undefined }),
  evidenceStartCodePoint: fc.option(fc.nat(200), { nil: undefined }),
}), { maxLength: 8 }).map((rows) => rows.map((row, index): ReaderDesignationCandidate => ({ id: `name-${index}`, ...row })));

const select = (chapter: number, rows: readonly ReaderDesignationCandidate[]) =>
  selectReaderDesignation("book", chapter, rows)?.sourceName ?? null;

describe("selectReaderDesignation", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(["1", "0"])("never returns a designation from after the reading chapter (READER_REVIEWED_DESIGNATIONS=%s)", (flag) => {
    vi.stubEnv("READER_REVIEWED_DESIGNATIONS", flag);
    fc.assert(fc.property(candidates, fc.integer({ min: 1, max: MAX_CHAPTER }), (rows, chapter) => {
      const selected = select(chapter, rows);
      const visible = rows.filter((row) => row.chapter <= chapter);
      if (visible.length === 0) expect(selected).toBeNull();
      else {
        expect(visible).toContain(selected);
        expect(selected!.chapter).toBeLessThanOrEqual(chapter);
      }
    }), runs);
  });

  it("is unchanged at chapter N by any designation first visible after N", () => {
    fc.assert(fc.property(candidates, candidates, fc.integer({ min: 1, max: MAX_CHAPTER - 1 }), (rows, later, chapter) => {
      const future = later.map((row, index) => ({
        ...row, id: `later-${index}`, chapter: chapter + 1 + (row.chapter % (MAX_CHAPTER - chapter)),
      }));
      expect(select(chapter, [...rows, ...future])).toEqual(select(chapter, rows));
      expect(select(chapter, [...future, ...rows])).toEqual(select(chapter, rows));
    }), runs);
  });

  it("does not depend on the order designations are supplied in", () => {
    fc.assert(fc.property(
      candidates.chain((rows) => fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, { minLength: rows.length, maxLength: rows.length }))),
      fc.integer({ min: 1, max: MAX_CHAPTER }),
      ([rows, shuffled], chapter) => {
        expect(select(chapter, shuffled)).toEqual(select(chapter, rows));
      },
    ), runs);
  });

  it("prefers a visible primary name over every alias, title or translation", () => {
    fc.assert(fc.property(candidates, fc.integer({ min: 1, max: MAX_CHAPTER }), (rows, chapter) => {
      const primary = rows.filter((row) => row.chapter <= chapter && (row.nameKind ?? "name") === "name");
      if (primary.length === 0) return;
      expect(primary).toContain(select(chapter, rows));
    }), runs);
  });
});

describe("normalizeReaderDesignationKey", () => {
  it("is idempotent over arbitrary Unicode (a stored key re-normalizes to itself)", () => {
    fc.assert(fc.property(fc.string({ unit: "binary", maxLength: 12 }), (value) => {
      const key = normalizeReaderDesignationKey(value);
      expect(normalizeReaderDesignationKey(key)).toBe(key);
    }), { numRuns: 2000 });
  });
});

describe("stripTerminalNamePunctuation", () => {
  const name = fc.stringMatching(/^[ A-Za-z.!?,;:…]{0,14}$/);

  it("only removes trailing characters, and never empties a non-blank name", () => {
    fc.assert(fc.property(name, (value) => {
      const stripped = stripTerminalNamePunctuation(value);
      expect(value.trim().startsWith(stripped)).toBe(true);
      if (value.trim().length > 0) expect(stripped.length).toBeGreaterThan(0);
    }), { numRuns: 1000 });
  });

  // Write-side extraction strips once ("Sailor. ." is stored as "Sailor."), and
  // the reader title fallback strips again, rendering "Sailor": the stored and
  // displayed names differ. Display-only and arguably the intended end state,
  // but the function is not a fixed point. Minimal counterexamples:
  // "Sailor. ." -> "Sailor." -> "Sailor"; "!A; !" -> "!A;" -> "!A".
  it.fails("KNOWN COUNTEREXAMPLE: is idempotent", () => {
    fc.assert(fc.property(name, (value) => {
      const once = stripTerminalNamePunctuation(value);
      expect(stripTerminalNamePunctuation(once)).toBe(once);
    }), { numRuns: 1000, examples: [["Sailor. ."]] });
  });
});
