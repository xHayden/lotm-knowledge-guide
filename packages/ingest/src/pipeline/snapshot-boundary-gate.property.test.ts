/**
 * The snapshot boundary skips a candidate's full page build when
 * `pageMaySelectBoundaryClaims` says the page cannot select a claim id. That
 * answer must be sound against the decision the full build makes
 * (`boundaryClaimIds` over `pageClaims`), whatever order the database returns
 * the page's rows in: the batched material and the page read the same rows,
 * but ties on their ORDER BY may come back in a different order. Invented
 * names and statements.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  boundaryClaimIds,
  pageClaims,
  pageMaySelectBoundaryClaims,
  type EditorialClaimSource,
} from "./snapshots";

const runs = { numRuns: 600 };

// Three names of one length, so an identity edge's rendering can depend on
// which comes first, and a short one.
const NAMES = ["Pell Arden", "Orrin Vale", "Sable Fenn", "Wick"] as const;
const name = fc.constantFrom(...NAMES);
// Statements about `a` (defining, appositive, episodic), meta prose, and
// statements about someone else that only mention `a`.
const TEMPLATES: Array<(a: string, b: string) => string> = [
  (a) => `${a} is a lamplighter on the eastern quay.`,
  (a, b) => `${a}, a ferryman, was known to ${b}.`,
  (a, b) => `${a} rowed ${b} across the harbor.`,
  (a, b) => `This chapter establishes that ${a} is the same person as ${b}.`,
  (a, b) => `The text explicitly states that ${b} and ${a} are one person.`,
  (a, b) => `${b} owed ${a} three copper coins.`,
];
const text = fc
  .tuple(fc.integer({ min: 0, max: TEMPLATES.length - 1 }), name, name)
  .map(([template, a, b]) => TEMPLATES[template]!(a, b));
const chapter = fc.integer({ min: 1, max: 4 });
const claimFields = {
  chapter,
  text,
  quote: fc.constant(null),
  status: fc.constantFrom("observed", "claimed", "confirmed") as fc.Arbitrary<
    "observed" | "claimed" | "confirmed"
  >,
  importance: fc.constantFrom("context", "notable") as fc.Arbitrary<
    "context" | "notable"
  >,
};
const withIds = <Row,>(prefix: string, rows: Row[]) =>
  rows.map((row, index) => ({ ...row, id: `${prefix}-${index}` }));

const page = fc
  .record({
    topic: fc.record({
      name,
      sourceName: fc.option(name, { nil: undefined }),
    }),
    aliases: fc.uniqueArray(name, { maxLength: 4 }).map((names) =>
      names.map((alias) => ({ name: alias })),
    ),
    observations: fc.array(fc.record(claimFields), { maxLength: 3 }),
    structuredDetails: fc.array(fc.record(claimFields), { maxLength: 2 }),
    relationships: fc.array(
      fc.record({
        ...claimFields,
        predicate: fc.constantFrom(
          "same_identity_as",
          "is_identity_of",
          "is_located_in",
          "is_part_of",
          "rowed_with",
          "is_a",
        ),
        direction: fc.constantFrom("outgoing", "incoming") as fc.Arbitrary<
          "outgoing" | "incoming"
        >,
        identityKind: fc.constantFrom(
          null,
          "same_referent",
          "renamed_designation",
        ) as fc.Arbitrary<null | "same_referent" | "renamed_designation">,
        relatedTopic: fc.record({ name }),
      }),
      { maxLength: 3 },
    ),
    contextualMentions: fc.array(
      fc.record({
        ...claimFields,
        sourceClaimKind: fc.constantFrom(
          "observation",
          "structured_detail",
        ) as fc.Arbitrary<"observation" | "structured_detail">,
        sourceTopic: fc.record({ name }),
      }),
      { maxLength: 3 },
    ),
  })
  .map(
    (value): EditorialClaimSource => ({
      ...value,
      observations: withIds("observation", value.observations),
      structuredDetails: withIds("detail", value.structuredDetails),
      relationships: withIds("relationship", value.relationships),
      contextualMentions: withIds("mention", value.contextualMentions),
    }),
  );

/** The same rows in any order. */
const permutation = <Row,>(rows: readonly Row[]) =>
  fc.shuffledSubarray([...rows], {
    minLength: rows.length,
    maxLength: rows.length,
  });
const reordered = (source: EditorialClaimSource) =>
  fc.record({
    topic: fc.constant(source.topic),
    aliases: permutation(source.aliases),
    observations: permutation(source.observations),
    structuredDetails: permutation(source.structuredDetails),
    relationships: permutation(source.relationships ?? []),
    contextualMentions: permutation(source.contextualMentions ?? []),
  });
const cases = page.chain((source) =>
  fc.record({
    source: fc.constant(source),
    other: reordered(source),
    chapter,
    recovering: fc.boolean(),
  }),
);

/** What the full page build selects at a boundary. */
const fullSelection = (
  source: EditorialClaimSource,
  boundary: number,
  recovering: boolean,
) =>
  boundaryClaimIds(
    pageClaims(source),
    source.topic.sourceName ?? source.topic.name,
    boundary,
    recovering,
  );

describe("pageMaySelectBoundaryClaims", () => {
  it("is false only when the full page build selects nothing, in any row order", () => {
    fc.assert(
      fc.property(cases, ({ source, other, chapter: boundary, recovering }) => {
        if (pageMaySelectBoundaryClaims(source, boundary, recovering)) return;
        expect(fullSelection(source, boundary, recovering)).toEqual([]);
        expect(fullSelection(other, boundary, recovering)).toEqual([]);
      }),
      runs,
    );
  }, 60_000);

  it("gives the same answer in every row order", () => {
    fc.assert(
      fc.property(cases, ({ source, other, chapter: boundary, recovering }) => {
        expect(pageMaySelectBoundaryClaims(other, boundary, recovering)).toBe(
          pageMaySelectBoundaryClaims(source, boundary, recovering),
        );
      }),
      runs,
    );
  }, 60_000);

  it("skips a real share of pages and lets through pages that select claims", () => {
    // Not vacuous: the generated pages include both outcomes.
    const sampled = fc.sample(cases, { numRuns: 2_000, seed: 20261206 });
    let skipped = 0;
    let selected = 0;
    for (const { source, chapter: boundary, recovering } of sampled) {
      if (!pageMaySelectBoundaryClaims(source, boundary, recovering)) {
        skipped += 1;
      } else if (fullSelection(source, boundary, recovering).length > 0) {
        selected += 1;
      }
    }
    expect(skipped).toBeGreaterThan(200);
    expect(selected).toBeGreaterThan(200);
  });

  it("answers true when an identity edge's rendering depends on alias order", () => {
    // Two equally long aliases both named in meta prose: the rendering picks
    // the first, so the full decision depends on the order the database
    // returns the aliases in.
    const edge = {
      id: "edge",
      chapter: 2,
      text: "This chapter establishes that Pell Arden is the same person as Orrin Vale.",
      quote: null,
      status: "observed" as const,
      importance: "context" as const,
      predicate: "same_identity_as",
      direction: "incoming" as const,
      identityKind: "same_referent" as const,
      relatedTopic: { name: "Wick" },
    };
    const inOrder = (aliases: string[]): EditorialClaimSource => ({
      topic: { name: "Wick", sourceName: "Pell Arden" },
      aliases: aliases.map((alias) => ({ name: alias })),
      observations: [],
      structuredDetails: [],
      relationships: [edge],
      contextualMentions: [],
    });
    const first = inOrder(["Pell Arden", "Orrin Vale"]);
    const second = inOrder(["Orrin Vale", "Pell Arden"]);
    expect(fullSelection(first, 2, false)).toEqual(["edge"]);
    expect(fullSelection(second, 2, false)).toEqual([]);
    expect(pageMaySelectBoundaryClaims(first, 2, false)).toBe(true);
    expect(pageMaySelectBoundaryClaims(second, 2, false)).toBe(true);
  });

  it("answers true when the Context cut falls inside a tie", () => {
    const empty: EditorialClaimSource = {
      topic: { name: "Wick" },
      aliases: [],
      observations: [],
      structuredDetails: [],
      relationships: [],
      contextualMentions: [],
    };
    expect(pageMaySelectBoundaryClaims(empty, 1, false)).toBe(false);
    expect(
      pageMaySelectBoundaryClaims({ ...empty, contextCutTied: true }, 1, false),
    ).toBe(true);
  });
});
