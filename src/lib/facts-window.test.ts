import { describe, expect, it } from "vitest";
import { factsWindow } from "./facts-window";

const fact = (chapter: number, importance = "supporting") => ({
  chapter,
  text: `fact-${chapter}`,
  importance,
});

describe("factsWindow", () => {
  it("passes a short list through untouched", () => {
    const facts = [fact(1), fact(2)];
    expect(factsWindow(facts, 40)).toEqual(facts);
  });

  it("keeps the head, so the origin is never inferred away", () => {
    const facts = Array.from({ length: 100 }, (_, i) => fact(i + 1));
    const window = factsWindow(facts, 40);
    const kept = window.filter((entry) => !("omitted" in entry));
    expect(kept.slice(0, 8).map((entry) => (entry as { chapter: number }).chapter))
      .toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("keeps the tail, so the present is never inferred away", () => {
    const facts = Array.from({ length: 100 }, (_, i) => fact(i + 1));
    const window = factsWindow(facts, 40);
    const kept = window.filter((entry) => !("omitted" in entry));
    expect((kept.at(-1) as { chapter: number }).chapter).toBe(100);
    expect(kept.length).toBe(40);
  });

  it("marks the gap explicitly instead of leaving a silent seam", () => {
    const facts = Array.from({ length: 100 }, (_, i) => fact(i + 1));
    const window = factsWindow(facts, 40);
    const elisions = window.filter((entry) => "omitted" in entry);
    expect(elisions).toHaveLength(1);
    expect((elisions[0] as { omitted: number }).omitted).toBe(60);
  });

  /**
   * A critical fact is never the one to drop for budget — even mid-gap, even
   * if it pushes the window slightly over the limit.
   */
  it("always keeps critical facts, splitting the elision around them", () => {
    const facts = Array.from({ length: 100 }, (_, i) =>
      fact(i + 1, i + 1 === 50 ? "critical" : "supporting"),
    );
    const window = factsWindow(facts, 40);
    const kept = window.filter((entry) => !("omitted" in entry));
    expect(kept.some((entry) => (entry as { chapter: number }).chapter === 50)).toBe(true);
    const elisions = window.filter((entry) => "omitted" in entry);
    expect(elisions).toHaveLength(2);
    const omittedTotal = elisions.reduce(
      (sum, entry) => sum + (entry as { omitted: number }).omitted,
      0,
    );
    // 100 facts, 41 kept (40 + 1 critical overflow), 59 accounted for in gaps.
    expect(omittedTotal).toBe(100 - kept.length);
  });

  it("preserves ascending order end to end", () => {
    const facts = Array.from({ length: 90 }, (_, i) => fact(i + 1));
    const kept = factsWindow(facts, 30).filter((entry) => !("omitted" in entry));
    const chapters = kept.map((entry) => (entry as { chapter: number }).chapter);
    expect([...chapters].sort((a, b) => a - b)).toEqual(chapters);
  });
});
