import { describe, expect, it } from "vitest";
import {
  applyClaimGroundingDecisions,
  bindClaimGroundingVerdicts,
  buildClaimWhitelist,
  extractCapitalizedPhrases,
  revisionPassesGrounding,
  sameChapterCanonicalNamesByRef,
  selectSuspiciousClaims,
  unresolvedClaimConfidenceCeiling,
  type GroundableClaim,
} from "./claim-grounding";
import type { ExtractionOutput } from "./contracts";

const leumiEvidence =
  "his views regarding society, humanities, economics, and politics remain incisive";

const leumiClaim: GroundableClaim = {
  candidateId: "claim-leumi",
  claimKind: "observation",
  readerText:
    "Leumi, the Lord of the Storms, holds incisive views regarding society, humanities, economics, and politics.",
  evidenceQuote: leumiEvidence,
  citedRefs: ["prior:1"],
  confidence: 1,
};

const leumiPriorNames = new Map<string, readonly string[]>([
  ["prior:1", ["Leumi"]],
]);

describe("capitalized phrase extraction", () => {
  it("splits apposition runs at token-final punctuation", () => {
    expect(
      extractCapitalizedPhrases(
        "Leumi, the Lord of the Storms, holds incisive views.",
      ),
    ).toEqual(["Leumi", "Lord of the Storms"]);
  });

  it("chains capitalized tokens through connector words only", () => {
    expect(
      extractCapitalizedPhrases(
        "The God of Steam and Machinery guided Emperor Roselle west",
      ),
    ).toEqual(["The God of Steam and Machinery", "Emperor Roselle"]);
  });

  it("excludes a single sentence-initial closed-class word", () => {
    expect(extractCapitalizedPhrases("His views were incisive.")).toEqual(
      [],
    );
    expect(extractCapitalizedPhrases("Both of them agreed. It held.")).toEqual(
      [],
    );
    // Open-class sentence starters remain routable noise by design.
    expect(
      extractCapitalizedPhrases("Advancing required a potion."),
    ).toEqual(["Advancing"]);
  });
});

describe("suspicious claim selection", () => {
  it("flags the Leumi apposition with exactly the ungrounded title", () => {
    const selections = selectSuspiciousClaims({
      claims: [leumiClaim],
      priorNamesByRef: leumiPriorNames,
      sameChapterNamesByRef: new Map(),
    });
    expect(selections).toHaveLength(1);
    expect(selections[0]).toMatchObject({
      claimIndex: 0,
      suspiciousPhrases: ["Lord of the Storms"],
      subjectNames: ["Leumi"],
    });
  });

  it("does not flag a benign subject substitution for a whitelisted name", () => {
    const substitution: GroundableClaim = {
      candidateId: "claim-klein",
      claimKind: "observation",
      readerText: "Klein's mother was a devout believer.",
      evidenceQuote: "His mother was a devout believer.",
      citedRefs: ["prior:2"],
      confidence: 1,
    };
    expect(
      selectSuspiciousClaims({
        claims: [substitution],
        priorNamesByRef: new Map([["prior:2", ["Klein Moretti", "Klein"]]]),
        sameChapterNamesByRef: new Map(),
      }),
    ).toEqual([]);
  });

  it("covers same-chapter canonical names but never same-chapter titles", () => {
    const output = {
      entities: [
        {
          candidateId: "entity-1",
          ref: "new:leumi",
          preferredName: "Leumi",
          kind: "person",
          nameKind: "name",
          blockId: "b1",
          evidenceQuote: "Leumi",
        },
      ],
      aliases: [
        {
          candidateId: "alias-1",
          entityRef: "new:leumi",
          name: "Lord of the Storms",
          nameKind: "title",
          blockId: "b1",
          evidenceQuote: "a believer of the Lord of the Storms",
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    } as unknown as ExtractionOutput;
    const sameChapter = sameChapterCanonicalNamesByRef(output);
    expect(sameChapter.get("new:leumi")).toEqual(["Leumi"]);
    // Variant D: the same-chapter TITLE is a co-suspect of the mis-parse and
    // must stay out of the whitelist, so the Leumi defect still flags.
    const selections = selectSuspiciousClaims({
      claims: [{ ...leumiClaim, citedRefs: ["new:leumi"] }],
      priorNamesByRef: new Map(),
      sameChapterNamesByRef: sameChapter,
    });
    expect(selections).toHaveLength(1);
    expect(selections[0]?.suspiciousPhrases).toEqual([
      "Lord of the Storms",
    ]);
  });
});

describe("deterministic revision re-check", () => {
  const whitelist = buildClaimWhitelist({
    evidenceQuote: leumiEvidence,
    citedRefs: ["prior:1"],
    priorNamesByRef: leumiPriorNames,
    sameChapterNamesByRef: new Map(),
  });

  it("accepts a revision grounded in quote and subject names", () => {
    expect(
      revisionPassesGrounding(
        "Leumi's views regarding society, humanities, economics, and politics remain incisive.",
        whitelist,
      ),
    ).toBe(true);
  });

  it("rejects a revision that reintroduces an uncovered phrase", () => {
    expect(
      revisionPassesGrounding(
        "Leumi, the Lord of the Storms, remains incisive.",
        whitelist,
      ),
    ).toBe(false);
  });

  it("rejects empty and oversized revisions", () => {
    expect(revisionPassesGrounding("   ", whitelist)).toBe(false);
    expect(
      revisionPassesGrounding(`Leumi ${"is incisive ".repeat(80)}`, whitelist),
    ).toBe(false);
  });
});

describe("batch verdict binding", () => {
  it("binds exact-cardinality verdicts by claimIndex", () => {
    expect(
      bindClaimGroundingVerdicts(
        [3, 7],
        [
          { claimIndex: 7, supported: true },
          { claimIndex: 3, supported: false },
        ],
      ),
    ).toEqual(
      new Map([
        [3, false],
        [7, true],
      ]),
    );
  });

  it("fails closed on missing, duplicate, or unexpected verdicts", () => {
    expect(
      bindClaimGroundingVerdicts([3, 7], [{ claimIndex: 3, supported: true }]),
    ).toEqual(
      new Map([
        [3, false],
        [7, false],
      ]),
    );
    expect(
      bindClaimGroundingVerdicts(
        [3, 7],
        [
          { claimIndex: 3, supported: true },
          { claimIndex: 3, supported: true },
        ],
      ),
    ).toEqual(
      new Map([
        [3, false],
        [7, false],
      ]),
    );
    expect(
      bindClaimGroundingVerdicts(
        [3, 7],
        [
          { claimIndex: 3, supported: true },
          { claimIndex: 9, supported: true },
        ],
      ),
    ).toEqual(
      new Map([
        [3, false],
        [7, false],
      ]),
    );
  });
});

describe("gate decision application", () => {
  const output = {
    entities: [],
    aliases: [],
    observations: [
      {
        candidateId: "claim-leumi",
        entityRef: "prior:1",
        readerText: leumiClaim.readerText,
        importance: "notable",
        epistemicStatus: "observed",
        confidence: 1,
        blockId: "b1",
        evidenceQuote: leumiEvidence,
      },
      {
        candidateId: "claim-other",
        entityRef: "prior:1",
        readerText: "Leumi spoke calmly.",
        importance: "minor",
        epistemicStatus: "observed",
        confidence: 1,
        blockId: "b1",
        evidenceQuote: "he spoke calmly",
      },
    ],
    relationships: [],
    details: [],
  } as unknown as ExtractionOutput;

  it("replaces reader text for an accepted revision, evidence unchanged", () => {
    const amended = applyClaimGroundingDecisions(
      output,
      new Map([["claim-leumi", "Leumi's views remain incisive."]]),
      new Set(),
    );
    expect(amended.observations[0]).toMatchObject({
      readerText: "Leumi's views remain incisive.",
      evidenceQuote: leumiEvidence,
      epistemicStatus: "observed",
      confidence: 1,
    });
    expect(amended.observations[1]).toBe(output.observations[1]);
    expect(amended.observations).toHaveLength(2);
  });

  it("clamps confidence for an unresolved claim without dropping or editing it", () => {
    const amended = applyClaimGroundingDecisions(
      output,
      new Map(),
      new Set(["claim-leumi"]),
    );
    expect(amended.observations[0]).toMatchObject({
      readerText: leumiClaim.readerText,
      epistemicStatus: "observed",
      confidence: unresolvedClaimConfidenceCeiling,
    });
    expect(amended.observations).toHaveLength(2);
  });
});
