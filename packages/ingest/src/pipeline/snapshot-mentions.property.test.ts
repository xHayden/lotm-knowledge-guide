/**
 * The snapshot boundary's name-mention schedule (December 6): each distinct
 * name's pattern is compiled once per chapter instead of once per name x
 * claim pair. The reference is the former per-pair test, verbatim; the
 * property asks the new predicate the same question for every name, in
 * order, over texts and names that stress Unicode case folding, regex
 * metacharacters and the letter/number boundary.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readerTextsMentionName } from "./snapshots";

/** The pre-December 6 readerTextMentionsName, verbatim apart from its name. */
function referenceTextMentionsName(text: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[^\\p{Letter}\\p{Number}])${escaped}([^\\p{Letter}\\p{Number}]|$)`,
    "iu",
  ).test(text);
}

// Case-folding edge cases (Kelvin sign, long s, final sigma, dotted and
// dotless i, a combining mark that folds to a letter, a number letter),
// regex metacharacters, separators, an astral character, and NUL.
const ALPHABET = [
  "a", "A", "k", "K", "\u212A", "s", "S", "\u017F", "\u00DF", "\u1E9E", "\u03A3", "\u03C3", "\u03C2",
  "i", "I", "\u0130", "\u0131", "\u0307", "\u0345", "\u03B9", "\u2167", "\u2177", "7", "\u0663",
  " ", ".", "-", "'", "(", ")", "[", "]", "*", "+", "?", "^", "$", "|", "\\", "{", "}",
  "\n", "\u0000", "\u{1f600}", "\u00E9", "e\u0301",
];
const fragment = fc.array(fc.constantFrom(...ALPHABET), { maxLength: 6 }).map((chars) => chars.join(""));
const NAMES = ["Klein", "Klein Moretti", "pen", "Mr. A", "K", "\u0130", "i\u0307", "\u03A3\u03B1\u03C2", "(\u2167)", "a+b", ""];
const name = fc.oneof(fc.constantFrom(...NAMES), fragment);
const caseVariant = (value: string, pattern: number) =>
  [...value]
    .map((char, index) => ((pattern >> (index % 16)) & 1 ? char.toUpperCase() : char.toLowerCase()))
    .join("");
const text = fc
  .array(
    fc.oneof(
      fragment,
      fc.tuple(fc.constantFrom(...NAMES), fc.nat(0xffff)).map(([value, pattern]) => caseVariant(value, pattern)),
    ),
    { maxLength: 6 },
  )
  .map((parts) => parts.join(""));

describe("readerTextsMentionName", () => {
  it("answers every name exactly as the per-pair test over the same texts", () => {
    fc.assert(
      fc.property(fc.array(text, { maxLength: 6 }), fc.array(name, { minLength: 1, maxLength: 24 }), (texts, names) => {
        const mentions = readerTextsMentionName(texts);
        for (const candidate of names) {
          expect(mentions(candidate), JSON.stringify({ texts, candidate })).toBe(
            texts.some((value) => referenceTextMentionsName(value, candidate)),
          );
        }
      }),
      {
        numRuns: 2000,
        examples: [
          [["The Loen Kingdom enacted the Basic Education Law."], ["Loen Kingdom", "pen", "Loen Kingdom"]],
          [["He opened it.", "A copper penny."], ["pen", "penny", "PENNY"]],
          [["\u0130stanbul"], ["\u0130", "i\u0307", "\u0130"]],
          [["i\u0307stanbul"], ["i\u0307", "\u0130"]],
          [[], ["", "Klein"]],
          [[""], ["", "Klein"]],
          [["Klein", "Moretti"], ["Klein Moretti", "Klein"]],
        ],
      },
    );
    // 2,000 cases take about 4 s alone; allow for a busy machine.
  }, 30_000);
});
