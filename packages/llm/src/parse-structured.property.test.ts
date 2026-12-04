/**
 * Property tests for parseStructuredContent: the single decoder every
 * structured model answer passes through (content-final agents, repairs,
 * unconstrained agent turns). Valid answers must decode to exactly the value
 * written; recovery paths may restore a dropped envelope but must neither
 * drop nor duplicate items.
 */
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { parseStructuredContent } from "./index";

const runs = { numRuns: 300 };

const itemSchema = z.object({ id: z.string(), n: z.number().int(), tags: z.array(z.string()) });
const schema = z.object({ items: z.array(itemSchema), note: z.string().nullable() });
const item = fc.record({ id: fc.string({ maxLength: 12 }), n: fc.integer(), tags: fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }) });
const value = fc.record({ items: fc.array(item, { maxLength: 5 }), note: fc.option(fc.string({ maxLength: 20 }), { nil: null }) });
// The same shape with no bracket or brace characters inside any string.
const bracketFree = (maxLength: number) => fc.string({ maxLength }).filter((text) => !/[[\]{}]/.test(text));
const bracketFreeValue = fc.record({
  items: fc.array(fc.record({ id: bracketFree(12), n: fc.integer(), tags: fc.array(bracketFree(6), { maxLength: 3 }) }), { maxLength: 5 }),
  note: fc.option(bracketFree(20), { nil: null }),
});
const indent = fc.constantFrom(undefined, 0, 2, "\t");
const space = fc.stringMatching(/^[ \n\t]{0,4}$/);
// Plain prose a model might wrap an answer in: no braces, brackets or quotes.
const prose = fc.stringMatching(/^[A-Za-z][A-Za-z ,.!:]{0,30}$/);
const fenced = (input: unknown, format?: string | number) => `\`\`\`json\n${JSON.stringify(input, null, format)}\n\`\`\``;

describe("parseStructuredContent", () => {
  it("decodes any valid answer to exactly the value written, whatever its formatting", () => {
    fc.assert(fc.property(value, indent, space, space, (input, format, before, after) => {
      expect(parseStructuredContent(schema, `${before}${JSON.stringify(input, null, format)}${after}`)).toEqual(input);
    }), runs);
  });

  it("decodes a fenced answer whose strings hold no brackets to exactly the value written", () => {
    fc.assert(fc.property(bracketFreeValue, indent, (input, format) => {
      expect(parseStructuredContent(schema, fenced(input, format))).toEqual(input);
    }), runs);
  });

  it("decodes an answer after a comma-free sentence of prose to exactly the value written", () => {
    fc.assert(fc.property(value, fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,30}[.!:]$/), (input, before) => {
      expect(parseStructuredContent(schema, `${before} ${JSON.stringify(input)}`)).toEqual(input);
    }), runs);
  });

  // Regression (fixed December 4): decoding used to run jsonrepair on the
  // WHOLE text before trying the brace-sliced candidate with plain
  // JSON.parse, so a fenced answer whose last string held "{" decoded to a
  // schema-valid wrong value (note "a {b" became 'a {b"}\n```'), and a fenced
  // "[" inside an array string or comma prose ('A, {...} A' read as an array)
  // was rejected. Exact JSON.parse now runs on every candidate first.
  it("decodes a fenced answer whose last string holds a brace", () => {
    expect(parseStructuredContent(schema, fenced({ items: [], note: "a {b" }))).toEqual({ items: [], note: "a {b" });
  });

  it("decodes any fenced answer to exactly the value written", () => {
    fc.assert(fc.property(value, indent, (input, format) => {
      expect(parseStructuredContent(schema, fenced(input, format))).toEqual(input);
    }), { ...runs, examples: [[{ items: [{ id: "", n: 0, tags: ["["] }], note: null }, undefined]] });
  });

  it("decodes an answer wrapped in any brace-free prose to exactly the value written", () => {
    fc.assert(fc.property(value, prose, prose, (input, before, after) => {
      expect(parseStructuredContent(schema, `${before} ${JSON.stringify(input)} ${after}`)).toEqual(input);
    }), { ...runs, examples: [[{ items: [], note: null }, "A,", "A"]] });
  });

  it("restores a dropped single-array envelope without losing or reordering items", () => {
    const arrayOnly = z.object({ items: z.array(itemSchema) });
    fc.assert(fc.property(fc.array(item, { maxLength: 6 }), (items) => {
      expect(parseStructuredContent(arrayOnly, JSON.stringify(items))).toEqual({ items });
    }), runs);
  });

  it("partitions a flattened multi-array answer by required fields, losing no item", () => {
    const left = z.object({ leftId: z.string(), weight: z.number() });
    const right = z.object({ rightId: z.string(), label: z.string() });
    const twoArrays = z.object({ lefts: z.array(left), rights: z.array(right) });
    const entry = fc.oneof(
      fc.record({ leftId: fc.string({ maxLength: 5 }), weight: fc.integer() }),
      fc.record({ rightId: fc.string({ maxLength: 5 }), label: fc.string({ maxLength: 5 }) }),
    );
    fc.assert(fc.property(fc.array(entry, { maxLength: 8 }), (entries) => {
      const output = parseStructuredContent(twoArrays, JSON.stringify(entries));
      expect(output.lefts).toEqual(entries.filter((row) => "leftId" in row));
      expect(output.rights).toEqual(entries.filter((row) => "rightId" in row));
    }), runs);
  });

  // Regression (fixed December 4, STRUCTURED_REJECT_REPEATED_FRAGMENTS): an
  // answer emitted twice (whitespace between) is turned into an array by
  // jsonrepair and used to be accepted as "fragmented envelopes" and
  // concatenated, silently duplicating every item; downstream, duplicate
  // candidateIds make extraction reject every candidate of that phase
  // (candidateHasUniqueId). Minimal counterexample:
  // '{"items":[x]}\n{"items":[x]}' decoded to items [x, x]. Only unconstrained
  // agent turns can emit two values; grammar-constrained calls cannot.
  it("never duplicates items when an answer is repeated", () => {
    const arrayOnly = z.object({ items: z.array(itemSchema) });
    fc.assert(fc.property(fc.array(item, { minLength: 1, maxLength: 4 }), (items) => {
      const once = JSON.stringify({ items });
      let decoded: { items: unknown[] } | null = null;
      try {
        decoded = parseStructuredContent(arrayOnly, `${once}\n${once}`);
      } catch {
        return; // refusing the ambiguous answer is acceptable
      }
      expect(decoded!.items).toHaveLength(items.length);
    }), { ...runs, examples: [[[{ id: "", n: 0, tags: [] }]]] });
  });

  it("refuses a repeated answer through the schema-invalid repair path, and =0 restores concatenation", () => {
    const arrayOnly = z.object({ items: z.array(itemSchema) });
    const x = { id: "x", n: 1, tags: [] };
    const repeated = `${JSON.stringify({ items: [x] })}\n${JSON.stringify({ items: [x] })}`;
    expect(() => parseStructuredContent(arrayOnly, repeated)).toThrow(/^OLLAMA_STRUCTURED_SCHEMA_INVALID:/);
    vi.stubEnv("STRUCTURED_REJECT_REPEATED_FRAGMENTS", "0");
    try {
      expect(parseStructuredContent(arrayOnly, repeated)).toEqual({ items: [x, x] });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("still merges distinct fragments, and keeps duplicates inside one fragment", () => {
    const twoArrays = z.object({ lefts: z.array(z.object({ a: z.number() })), rights: z.array(z.object({ b: z.number() })) });
    expect(parseStructuredContent(twoArrays, JSON.stringify([{ lefts: [{ a: 1 }, { a: 1 }] }, { rights: [{ b: 1 }] }, { lefts: [] }])))
      .toEqual({ lefts: [{ a: 1 }, { a: 1 }], rights: [{ b: 1 }] });
    // Equal JSON under different properties is not a repeat.
    const sameShape = z.object({ lefts: z.array(z.object({ a: z.number() })), rights: z.array(z.object({ a: z.number() })) });
    expect(parseStructuredContent(sameShape, JSON.stringify([{ lefts: [{ a: 1 }] }, { rights: [{ a: 1 }] }])))
      .toEqual({ lefts: [{ a: 1 }], rights: [{ a: 1 }] });
  });
});
