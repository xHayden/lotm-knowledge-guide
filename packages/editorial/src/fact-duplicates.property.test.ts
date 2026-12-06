/**
 * The fact duplicate index must answer exactly what comparing a fact with
 * every kept fact answers (`substantiallyDuplicatesFact`), for any facts and
 * any token order. Invented vocabulary: small, so duplicates are common and
 * every overlap size occurs.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  cachedFactTokens,
  FactDuplicateIndex,
  substantiallyDuplicatesFact,
} from "./index";

const runs = { numRuns: 400 };

const WORDS = [
  "amber", "lantern", "harbor", "quill", "velvet", "orchard", "comet",
  "tide", "copper", "mirror", "Amber", "LANTERN",
  // Ignored function words and punctuation-bearing tokens.
  "the", "was", "is", "a", "that", "had",
  "harbor,", "quill.", "(velvet)", "orchard—comet", "tide's", "mirror?",
];

const fact = fc
  .array(fc.constantFrom(...WORDS), { minLength: 0, maxLength: 9 })
  .map((words) => words.join(" "));
const facts = fc.array(fact, { maxLength: 40 });

/** The former article loop: keep a fact unless it duplicates a kept one. */
function naiveUnique(texts: readonly string[]) {
  const kept: string[] = [];
  const decisions: boolean[] = [];
  for (const text of texts) {
    const duplicate = kept.some((existing) =>
      substantiallyDuplicatesFact(existing, text),
    );
    decisions.push(duplicate);
    if (!duplicate) kept.push(text);
  }
  return decisions;
}

function indexedUnique(texts: readonly string[], corpus: readonly string[]) {
  const index = new FactDuplicateIndex(corpus, cachedFactTokens());
  const decisions: boolean[] = [];
  for (const text of texts) {
    const duplicate = index.duplicates(text);
    decisions.push(duplicate);
    if (!duplicate) index.add(text);
  }
  return decisions;
}

describe("FactDuplicateIndex", () => {
  it("keeps exactly the facts the pairwise loop keeps, whatever the frequency corpus", () => {
    fc.assert(
      fc.property(facts, fc.array(fact, { maxLength: 10 }), (texts, other) => {
        const expected = naiveUnique(texts);
        // Rarest-first from the facts themselves, from unrelated text, and
        // from no corpus at all (lexical order): the answer never changes.
        expect(indexedUnique(texts, texts)).toEqual(expected);
        expect(indexedUnique(texts, other)).toEqual(expected);
        expect(indexedUnique(texts, [])).toEqual(expected);
      }),
      runs,
    );
  }, 60_000);

  it("answers any query like comparing it with every added fact", () => {
    fc.assert(
      fc.property(facts, fc.array(fact, { maxLength: 20 }), (added, queries) => {
        const index = new FactDuplicateIndex(added);
        for (const text of added) index.add(text);
        for (const query of queries) {
          expect(index.duplicates(query)).toBe(
            added.some((text) => substantiallyDuplicatesFact(text, query)),
          );
        }
      }),
      runs,
    );
  }, 60_000);

  it("finds a duplicate at every token-set size, both larger and smaller", () => {
    const words = WORDS.slice(0, 10).map((word) => word.toLowerCase());
    for (let size = 1; size <= 10; size += 1) {
      const base = words.slice(0, size).join(" ");
      const index = new FactDuplicateIndex();
      index.add(base);
      // A superset of the kept fact and a subset of it both duplicate it.
      expect(index.duplicates(`${base} zephyr`)).toBe(true);
      expect(index.duplicates(words.slice(0, Math.max(1, size - 1)).join(" ")))
        .toBe(substantiallyDuplicatesFact(base, words.slice(0, Math.max(1, size - 1)).join(" ")));
    }
  }, 60_000);

  it("treats a fact without tokens as neither duplicate nor duplicated", () => {
    const index = new FactDuplicateIndex();
    expect(index.duplicates("the a is")).toBe(false);
    index.add("the a is");
    expect(index.duplicates("")).toBe(false);
    expect(index.duplicates("amber")).toBe(false);
  });
});

describe("cachedFactTokens", () => {
  it("gives substantiallyDuplicatesFact the same answer as fresh tokens", () => {
    fc.assert(
      fc.property(fact, fact, (left, right) => {
        const tokens = cachedFactTokens();
        expect(substantiallyDuplicatesFact(left, right, tokens)).toBe(
          substantiallyDuplicatesFact(left, right),
        );
        // Asked again, now from the cache.
        expect(substantiallyDuplicatesFact(right, left, tokens)).toBe(
          substantiallyDuplicatesFact(left, right),
        );
      }),
      runs,
    );
  }, 60_000);
});
