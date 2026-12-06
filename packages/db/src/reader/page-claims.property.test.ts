/**
 * The batched claim material reads one Context row past an article's cut
 * and gives the page's Context rows only when the database's order of tied
 * rows cannot decide which rows the article keeps. Invented rows.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { firstContextRows } from "./page-claims";

const runs = { numRuns: 500 };
const LIMIT = 4;
const row = fc.record({
  chapter: fc.integer({ min: 1, max: 2 }),
  sequence: fc.integer({ min: 0, max: 3 }),
  id: fc.uuid(),
});
const key = (value: { chapter: number; sequence: number }) =>
  value.chapter * 100 + value.sequence;

describe("firstContextRows", () => {
  it("gives the first rows when the cut is decided, and null when a tie decides it", () => {
    fc.assert(
      fc.property(fc.array(row, { maxLength: 9 }), (rows) => {
        const ordered = rows.slice().sort((left, right) => key(left) - key(right));
        const tied =
          ordered.length > LIMIT &&
          key(ordered[LIMIT - 1]!) === key(ordered[LIMIT]!);
        const first = firstContextRows(rows, LIMIT);
        if (tied) {
          expect(first).toBeNull();
          return;
        }
        const ids = (values: readonly { id: string }[]) =>
          values.map((value) => value.id).sort();
        // Every order consistent with the ORDER BY keeps these rows.
        expect(ids(first!)).toEqual(ids(ordered.slice(0, LIMIT)));
        expect(first!.length).toBe(Math.min(rows.length, LIMIT));
      }),
      runs,
    );
  });

  it("gives the same rows for any order of the same rows", () => {
    fc.assert(
      fc.property(
        fc.array(row, { maxLength: 9 }).chain((rows) =>
          fc.tuple(
            fc.constant(rows),
            fc.shuffledSubarray(rows, {
              minLength: rows.length,
              maxLength: rows.length,
            }),
          ),
        ),
        ([rows, shuffled]) => {
          const ids = (values: readonly { id: string }[] | null) =>
            values?.map((value) => value.id).sort() ?? null;
          expect(ids(firstContextRows(shuffled, LIMIT))).toEqual(
            ids(firstContextRows(rows, LIMIT)),
          );
        },
      ),
      runs,
    );
  });
});
