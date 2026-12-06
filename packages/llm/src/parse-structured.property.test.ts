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

// fast-check draws a fresh seed on every run, so each run explores new inputs
// and a rare counterexample can surface only occasionally. A failure message
// prints `{ seed, path }`: FC_SEED=<seed> FC_PATH=<path> replays exactly that
// case, and FC_NUM_RUNS searches harder (e.g. 100000) without pinning a seed.
const runs = {
  numRuns: process.env.FC_NUM_RUNS ? Number(process.env.FC_NUM_RUNS) : 300,
  ...(process.env.FC_SEED ? { seed: Number(process.env.FC_SEED) } : {}),
  ...(process.env.FC_PATH ? { path: process.env.FC_PATH } : {}),
};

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
const fence = (text: string) => `\`\`\`json\n${text}\n\`\`\``;
const fenced = (input: unknown, format?: string | number) => fence(JSON.stringify(input, null, format));
// Strings biased toward the bracket shapes jsonrepair misreads.
const trickyText = fc.oneof(fc.string({ maxLength: 6 }), fc.constantFrom("/", "/[", "/{", "[", "{", "a/[", "\\"));
const trickyItem = fc.record({ id: trickyText, n: fc.integer(), tags: fc.array(trickyText, { maxLength: 3 }) });
// Two answers that are not a clean (newline- or comma-separated) sequence.
type Apart = { shape: "space" | "fence" | "prose"; gap: string };
const apart: fc.Arbitrary<Apart> = fc.oneof(
  fc.record({ shape: fc.constant("space" as const), gap: fc.stringMatching(/^[ \t]{1,3}$/) }),
  fc.record({ shape: fc.constant("fence" as const), gap: fc.constantFrom("", " ", "\n", "\n\n") }),
  fc.record({ shape: fc.constant("prose" as const), gap: prose }),
);
const writeApart = (first: string, second: string, { shape, gap }: Apart) =>
  shape === "space" ? `${first}${gap}${second}`
    : shape === "fence" ? `${fence(first)}${gap}${fence(second)}`
      : `${first}\n${gap}\n${second}`;
// The December 6 counterexample: a valid string ending in an unclosed bracket
// right before its closer ("/[" then "]"), after a string holding "/".
const triggerItems = [{ id: "", n: 0, tags: ["/"] }, { id: "", n: 0, tags: ["/["] }];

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
  // '{"items":[x]}\n{"items":[x]}' decoded to items [x, x]. A format-enforcing
  // runtime emits one value; in recorded traffic, Gateway models and gemma4
  // MLX emitted several, on formatted and unconstrained turns alike.
  //
  // Regression (fixed December 6): a repeated answer is not valid JSON, so it
  // reached jsonrepair, whose string heuristics reopen a valid string that
  // ends in an unclosed bracket right before its closer ("/[" then "]"); the
  // "/" then read as a regex literal running into the second copy, merging
  // both copies into ONE object with an extra, corrupted item that the
  // repeated-fragment check never saw (2 items became 3; about 1 input in
  // 15,000 here, so roughly 2% of 300-run passes failed). Several complete
  // values are now each decoded with exact JSON.parse before any repair.
  // Shrunk counterexample: items [{tags:["/"]}, {tags:["/["]}] (ids "", n 0).
  // A decode must be exactly one copy, not just the right length: the same
  // corruption also produced same-length wrong values.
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
      expect(decoded).toEqual({ items });
    }), {
      ...runs,
      examples: [
        [[{ id: "", n: 0, tags: [] }]],
        [[{ id: "", n: 0, tags: ["/"] }, { id: "", n: 0, tags: ["/["] }]],
      ],
    });
  });

  it("refuses a repeated answer whose string ends in an unclosed bracket instead of merging its copies", () => {
    const arrayOnly = z.object({ items: z.array(itemSchema) });
    const once = JSON.stringify({ items: [{ id: "", n: 0, tags: ["/"] }, { id: "", n: 0, tags: ["/["] }] });
    expect(() => parseStructuredContent(arrayOnly, `${once}\n${once}`)).toThrow(/^OLLAMA_STRUCTURED_SCHEMA_INVALID:/);
  });

  it("decodes newline- or comma-delimited fragments exactly, whatever their strings hold", () => {
    const twoArrays = z.object({ lefts: z.array(itemSchema), rights: z.array(itemSchema) });
    const separator = fc.constantFrom("\n", "\r\n", ",", ", ", "\n\n", " \n\t", ",\n");
    fc.assert(fc.property(fc.array(trickyItem, { maxLength: 3 }), fc.array(trickyItem, { maxLength: 3 }), separator, (lefts, rights, between) => {
      const content = `${JSON.stringify({ lefts })}${between}${JSON.stringify({ rights })}`;
      expect(parseStructuredContent(twoArrays, content)).toEqual({ lefts, rights });
    }), runs);
  });

  // Regression (fixed December 6, STRUCTURED_REJECT_MULTIPLE_VALUES): two
  // complete answers that are NOT a clean sequence (copies separated only by
  // spaces, each in its own fence, or with prose between) still went to
  // jsonrepair whole, and the "/[" trigger merged them into one schema-valid
  // object with an extra, corrupted item, about 1 input in 15,000 per shape
  // with arbitrary strings. Such a text is now refused before jsonrepair runs.
  // The property allows an exact decode too (one written value, or both
  // concatenated item for item), so it states the safety requirement rather
  // than the current refusal; the next test pins the refusal itself.
  it("refuses or decodes exactly two answers that are not a clean sequence, never merging them", () => {
    const arrayOnly = z.object({ items: z.array(itemSchema) });
    const items = fc.array(trickyItem, { minLength: 1, maxLength: 3 });
    // A null second answer repeats the first.
    fc.assert(fc.property(items, fc.option(items, { nil: null }), apart, (first, second, between) => {
      const a = { items: first };
      const b = { items: second ?? first };
      let decoded: unknown;
      try {
        decoded = parseStructuredContent(arrayOnly, writeApart(JSON.stringify(a), JSON.stringify(b), between));
      } catch (error) {
        expect((error as Error).message).toMatch(/^OLLAMA_STRUCTURED_/);
        return;
      }
      expect([a, b, { items: [...a.items, ...b.items] }]).toContainEqual(decoded);
    }), {
      ...runs,
      examples: [
        [triggerItems, null, { shape: "space", gap: " " }],
        [triggerItems, null, { shape: "fence", gap: "\n" }],
        [triggerItems, null, { shape: "prose", gap: "Here it is again:" }],
      ],
    });
  });

  it("refuses the '/[' trigger in each non-sequence shape before jsonrepair, and =0 restores the corrupted merge", () => {
    const arrayOnly = z.object({ items: z.array(itemSchema) });
    const once = JSON.stringify({ items: triggerItems });
    const shapes: Apart[] = [{ shape: "space", gap: " " }, { shape: "fence", gap: "\n" }, { shape: "prose", gap: "Again:" }];
    for (const shape of shapes) {
      expect(() => parseStructuredContent(arrayOnly, writeApart(once, once, shape))).toThrow(/^OLLAMA_STRUCTURED_JSON_INVALID$/);
    }
    vi.stubEnv("STRUCTURED_REJECT_MULTIPLE_VALUES", "0");
    try {
      for (const shape of shapes) {
        // jsonrepair reopens "/[" before its closer and the "/" swallows the
        // boundary: one object whose third item holds the second copy's text.
        const merged = parseStructuredContent(arrayOnly, writeApart(once, once, shape));
        expect(merged.items).toHaveLength(3);
        expect(merged.items.slice(0, 1)).toEqual(triggerItems.slice(0, 1));
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("still repairs one malformed answer: its complete nested objects are not top-level values", () => {
    const arrayOnly = z.object({ items: z.array(itemSchema) });
    const items = [{ id: "a", n: 1, tags: [] }, { id: "b", n: 2, tags: ["x"] }];
    const trailingComma = JSON.stringify({ items }).replace(/\]\}$/, ",]}");
    for (const text of [trailingComma, fence(trailingComma)]) {
      expect(parseStructuredContent(arrayOnly, text)).toEqual({ items });
    }
  });

  // Regression (independent review, December 6): the first version of the
  // multi-value detector also scanned the first-to-last-brace slice and
  // counted scalar arrays. It refused single answers jsonrepair used to fix:
  // a bare root array with one fixable element (the slice exposed its
  // elements), prose citing "[1]" and "[2]" before one fixable object, and a
  // malformed object closed early by a stray quote with scalar-array members
  // after it. A single answer must decode exactly as it does with =0.
  const withFlag = (flag: "0" | undefined, run: () => unknown) => {
    if (flag) vi.stubEnv("STRUCTURED_REJECT_MULTIPLE_VALUES", flag);
    try {
      return { value: run() };
    } catch (error) {
      return { error: (error as Error).message };
    } finally {
      vi.unstubAllEnvs();
    }
  };
  const verdicts = z.object({ verdicts: z.array(z.object({ sentenceIndex: z.number().int(), supported: z.boolean() })) });

  it("decodes a single fixable answer exactly as =0 does when brackets surround or split it", () => {
    const flat = z.object({ r: z.string(), x: z.array(z.number()), y: z.array(z.number()) });
    const cases: Array<[z.ZodType, string]> = [
      [verdicts, '[{"sentenceIndex":0,"supported":true},{"sentenceIndex":1,"supported":true},{"sentenceIndex":2,"supported":True}]'],
      [verdicts, '[{"sentenceIndex":0,"supported":true},{"sentenceIndex":1,"supported":false},]'],
      [schema, 'According to [1] and [2], the answer is {"items": [], "note": null,}'],
      [flat, '{"r": "5" tall}", "x": [1], "y": [2]}'],
    ];
    for (const [caseSchema, text] of cases) {
      const restored = withFlag("0", () => parseStructuredContent(caseSchema, text));
      expect(restored).toHaveProperty("value");
      expect(withFlag(undefined, () => parseStructuredContent(caseSchema, text))).toEqual(restored);
    }
  });

  it("decodes one answer amid bracketed citations exactly as =0 does", () => {
    const citations = fc
      .tuple(prose, fc.array(fc.nat(20), { maxLength: 3 }))
      .map(([text, numbers]) => [text, ...numbers.map((n) => `[${n}]`)].join(" "));
    fc.assert(fc.property(value, citations, citations, fc.boolean(), (input, before, after, trailingComma) => {
      const answer = JSON.stringify(input).replace(/\}$/, trailingComma ? ",}" : "}");
      const text = `${before}\n${answer}\n${after}`;
      expect(withFlag(undefined, () => parseStructuredContent(schema, text)))
        .toEqual(withFlag("0", () => parseStructuredContent(schema, text)));
    }), runs);
  });

  it("refuses a repeated bare root array of objects", () => {
    const once = JSON.stringify([{ sentenceIndex: 0, supported: true }]);
    expect(() => parseStructuredContent(verdicts, `${once} ${once}`)).toThrow(/^OLLAMA_STRUCTURED_JSON_INVALID$/);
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
