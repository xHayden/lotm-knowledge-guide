import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import type { ExtractionOutput } from "./contracts";
import {
  inventoryDeterministicMentions,
  reconcileMentionCoverage,
  selectReferentCoverageGaps,
  selectTargetedCoverageGaps,
} from "./coverage";

/**
 * Regression battery for the MATCHED_ACCEPTED_CLAIM designation check
 * (COVERAGE_CLAIM_DESIGNATION_MATCH, default ON, "0" restores the prior
 * adjudication byte-identically).
 *
 * The audited ch3 shape this pins: observations ABOUT Melissa were bound to
 * the Klein/Benson/Klein's-mother refs, and because reader-text overlap alone
 * matched, every "Melissa" mention flowed
 * deterministic_capitalized -> covered|MATCHED_ACCEPTED_CLAIM with 1
 * candidate.
 *
 * SCOPE — what the check is (and is not): it is an audit-manifest HONESTY fix
 * plus a gleaning-gap requiredness upgrade. The coverage manifest stops
 * recording false covered|MATCHED_ACCEPTED_CLAIM rows for misbound claims,
 * and a registry-matched mention such a claim used to cover can now surface
 * REQUIRED targeted-gleaning work. It does NOT force the referent-recall
 * lane: that lane is claim-independent (selectReferentCoverageGaps runs on
 * the raw pre-phase scaffold before any claims exist), so a misbound claim
 * never silenced it and un-covering a mention cannot re-open it. The
 * proposal-side ch3 fix lives in extract.ts's deterministic filters
 * (EXTRACT_EVIDENCE_FIRST_OCCURRENCE / EXTRACT_REF_COLLISION_KEEP_VALID —
 * the byte-proven cache showed the recall responses DID emit the Melissa
 * candidate and post-processing dropped it; EXTRACT_RECALL_PROPOSAL_VERIFIED
 * is correspondence telemetry only, extract-recall-proposal.test.ts).
 */

const block = (text: string): SourceBlock => ({
  id: "block-1",
  order: 0,
  kind: "paragraph",
  text,
  startCodePoint: 100,
  endCodePoint: 100 + [...text].length,
});

const emptyOutput = (): ExtractionOutput => ({
  entities: [],
  aliases: [],
  observations: [],
  relationships: [],
  details: [],
});

// The exact audited shape: a possessive-dense sentence about Melissa, an
// accepted Klein entity, and an observation about Melissa MISBOUND to Klein.
const misboundFixture = () => {
  const source = block(
    "Melissa's ambition is to become a steam mechanic. Klein watched her leave.",
  );
  const output = emptyOutput();
  output.entities.push({
    candidateId: "entity:klein",
    ref: "new:klein",
    preferredName: "Klein",
    kind: "person",
    blockId: source.id,
    evidenceQuote: "Klein watched her leave.",
  });
  output.observations.push({
    candidateId: "observation:melissa-ambition",
    // The misbinding under test: a fact about Melissa bound to Klein's ref.
    entityRef: "new:klein",
    readerText: "Melissa's ambition is to become a steam mechanic.",
    importance: "notable",
    epistemicStatus: "observed",
    confidence: 1,
    blockId: source.id,
    evidenceQuote: "Melissa's ambition is to become a steam mechanic",
  });
  const scaffold = inventoryDeterministicMentions([source]);
  const referentGaps = selectReferentCoverageGaps({
    blocks: [source],
    scaffold,
  });
  return { source, output, scaffold, referentGaps };
};

const melissaMention = (
  mentions: ReturnType<typeof reconcileMentionCoverage>,
) =>
  mentions.find(
    (mention) =>
      mention.detector === "deterministic_capitalized" &&
      mention.exactText === "Melissa",
  );

describe("MATCHED_ACCEPTED_CLAIM designation check", () => {
  const environmentFlag = "COVERAGE_CLAIM_DESIGNATION_MATCH";
  let savedEnvironmentFlag: string | undefined;
  beforeEach(() => {
    savedEnvironmentFlag = process.env[environmentFlag];
    delete process.env[environmentFlag];
  });
  afterEach(() => {
    if (savedEnvironmentFlag === undefined) {
      delete process.env[environmentFlag];
    } else {
      process.env[environmentFlag] = savedEnvironmentFlag;
    }
  });

  it('"0" restores the audited misbound adjudication byte-identically: covered|MATCHED_ACCEPTED_CLAIM with 1 candidate', () => {
    const { source, output, scaffold, referentGaps } = misboundFixture();
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      referentGaps,
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "0" },
    });
    expect(melissaMention(reconciled)).toMatchObject({
      detector: "deterministic_capitalized",
      disposition: "covered",
      reasonCode: "MATCHED_ACCEPTED_CLAIM",
      candidateIds: ["observation:melissa-ambition"],
    });
  });

  it("flag ON flips the exact audited shape to the referent gap lane, as an unmatched mention", () => {
    const { source, output, scaffold, referentGaps } = misboundFixture();
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      referentGaps,
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    // No new disposition is invented: the mention falls through to the same
    // referent-recall gap adjudication an entirely unmatched mention lands
    // in, so the manifest records the truthful REFERENT_RECALL_UNRESOLVED
    // instead of a false covered|MATCHED_ACCEPTED_CLAIM. (Manifest honesty
    // only — the referent-recall lane itself already ran on the claim-free
    // scaffold and is not re-opened by this adjudication.)
    expect(melissaMention(reconciled)).toMatchObject({
      disposition: "unresolved",
      reasonCode: "REFERENT_RECALL_UNRESOLVED",
      candidateIds: [],
    });
  });

  it("flag defaults ON when neither config nor environment supplies it", () => {
    const { source, output, scaffold, referentGaps } = misboundFixture();
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      referentGaps,
    });
    expect(melissaMention(reconciled)).toMatchObject({
      disposition: "unresolved",
      reasonCode: "REFERENT_RECALL_UNRESOLVED",
    });
  });

  it("keeps a correctly bound claim covered under the flag (entity preferredName designation)", () => {
    const { source, output, scaffold, referentGaps } = misboundFixture();
    output.entities.push({
      candidateId: "entity:melissa",
      ref: "new:melissa",
      preferredName: "Melissa",
      kind: "person",
      // Different block so the accepted-name lane cannot cover the mention on
      // its own; coverage must come from the claim lane under test.
      blockId: "block-elsewhere",
      evidenceQuote: "Melissa",
    });
    output.observations[0]!.entityRef = "new:melissa";
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      referentGaps,
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    expect(melissaMention(reconciled)).toMatchObject({
      disposition: "covered",
      reasonCode: "MATCHED_ACCEPTED_CLAIM",
      candidateIds: ["observation:melissa-ambition"],
    });
  });

  it("accepts an alias designation of a bound entity as an exact match", () => {
    const { source, output, scaffold, referentGaps } = misboundFixture();
    output.aliases.push({
      candidateId: "alias:melissa",
      entityRef: "new:klein",
      name: "Melissa",
      nameKind: "name",
      blockId: "block-elsewhere",
      evidenceQuote: "Melissa",
    });
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      referentGaps,
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    expect(melissaMention(reconciled)).toMatchObject({
      disposition: "covered",
      reasonCode: "MATCHED_ACCEPTED_CLAIM",
    });
  });

  it("resolves prior-corpus designations through the receipt (knownName and currentMention)", () => {
    const source = block(
      "Melissa's ambition is to become a steam mechanic.",
    );
    const output = emptyOutput();
    output.observations.push({
      candidateId: "observation:melissa-prior",
      entityRef: "receipt:melissa-7",
      readerText: "Melissa's ambition is to become a steam mechanic.",
      importance: "notable",
      epistemicStatus: "observed",
      confidence: 1,
      blockId: source.id,
      evidenceQuote: "Melissa's ambition is to become a steam mechanic",
    });
    const scaffold = inventoryDeterministicMentions([source]);
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [
        {
          currentMention: "her",
          blockId: source.id,
          receiptId: "receipt:melissa-7",
          knownName: "Melissa",
        },
      ],
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    expect(melissaMention(reconciled)).toMatchObject({
      disposition: "covered",
      reasonCode: "MATCHED_ACCEPTED_CLAIM",
      candidateIds: ["observation:melissa-prior"],
    });
  });

  it("gates relationship and structured-detail bound refs the same way", () => {
    const source = block(
      "Melissa's weekly school fees cost nine pence, Benson said.",
    );
    const output = emptyOutput();
    output.entities.push(
      {
        candidateId: "entity:benson",
        ref: "new:benson",
        preferredName: "Benson",
        kind: "person",
        blockId: source.id,
        evidenceQuote: "Benson said.",
      },
      {
        candidateId: "entity:klein",
        ref: "new:klein",
        preferredName: "Klein",
        kind: "person",
        blockId: "block-elsewhere",
        evidenceQuote: "Klein",
      },
    );
    output.relationships.push({
      candidateId: "relationship:misbound",
      subjectRef: "new:benson",
      predicate: "pays_school_fees_of",
      objectRef: "new:klein",
      readerText: "Melissa's weekly school fees cost nine pence.",
      importance: "notable",
      epistemicStatus: "observed",
      confidence: 1,
      blockId: source.id,
      evidenceQuote: "Melissa's weekly school fees cost nine pence",
    });
    output.details.push({
      candidateId: "detail:misbound",
      subjectRef: "new:benson",
      relatedRef: null,
      detailKind: "other",
      position: null,
      amount: "9",
      unit: "pence",
      readerText: "Melissa's weekly school fees cost nine pence.",
      importance: "notable",
      epistemicStatus: "observed",
      confidence: 1,
      blockId: source.id,
      evidenceQuote: "school fees cost nine pence",
    });
    const scaffold = inventoryDeterministicMentions([source]);
    const referentGaps = selectReferentCoverageGaps({
      blocks: [source],
      scaffold,
    });
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      referentGaps,
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    // Neither the relationship ({Benson, Klein}) nor the detail ({Benson})
    // binds an entity for which "Melissa" is a designation.
    expect(melissaMention(reconciled)).toMatchObject({
      disposition: "unresolved",
      reasonCode: "REFERENT_RECALL_UNRESOLVED",
    });
    // The relationship still covers a mention that IS a designation of a
    // bound entity ("Benson").
    expect(
      reconciled.find(
        (mention) =>
          mention.detector === "deterministic_capitalized" &&
          mention.exactText === "Benson" &&
          mention.disposition === "covered",
      ),
    ).toBeDefined();
  });

  it("upgrades a registry-matched mention to required targeted-gleaning work when a misbound claim no longer covers it", () => {
    const source = block(
      "The ritual appears in Quintessential Divination and Arcane Arts.",
    );
    const output = emptyOutput();
    output.entities.push({
      candidateId: "entity:oren",
      ref: "new:oren",
      preferredName: "Oren",
      kind: "person",
      blockId: "block-elsewhere",
      evidenceQuote: "Oren",
    });
    // Misbound claim: its reader text names the book, but it is bound to Oren.
    output.observations.push({
      candidateId: "observation:misbound-book",
      entityRef: "new:oren",
      readerText:
        "The ritual appears in Quintessential Divination and Arcane Arts.",
      importance: "notable",
      epistemicStatus: "observed",
      confidence: 1,
      blockId: source.id,
      evidenceQuote:
        "ritual appears in Quintessential Divination and Arcane Arts",
    });
    const scaffold = inventoryDeterministicMentions([source]);
    const preliminary = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    // Under the flag the mention is NOT covered by the misbound claim, so the
    // existing targeted lane sees it and produces REQUIRED gleaning work —
    // the gleaning-gap requiredness half of this check's actual scope.
    const gaps = selectTargetedCoverageGaps({
      blocks: [source],
      scaffold: preliminary,
      registry: [
        {
          ref: "current:5",
          preferredName:
            "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
        },
      ],
    });
    expect(gaps).toEqual([
      expect.objectContaining({
        kind: "unresolved_partial_designation",
        required: true,
        exactText: "Quintessential Divination and Arcane Arts",
      }),
    ]);
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      targetedGaps: gaps,
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    expect(
      reconciled.find(
        (mention) =>
          mention.exactText === "Quintessential Divination and Arcane Arts",
      ),
    ).toMatchObject({
      disposition: "unresolved",
      reasonCode: "TARGETED_GLEANING_UNRESOLVED",
    });
  });

  it("leaves claims whose bound refs carry no boundary-resolvable designation alone (fail open)", () => {
    // Synthetic shape used by older fixtures: claims cite refs that appear in
    // no entity, alias, or receipt. The boundary cannot disprove those, so the
    // prior adjudication stands.
    const source = block(
      "The ritual appears in Quintessential Divination and Arcane Arts.",
    );
    const output = emptyOutput();
    output.relationships.push({
      candidateId: "relationship:ritual-book",
      subjectRef: "new:ritual",
      predicate: "is_described_in",
      objectRef: "new:book",
      readerText:
        "The ritual is described in Quintessential Divination and Arcane Arts.",
      importance: "notable",
      epistemicStatus: "observed",
      confidence: 1,
      blockId: source.id,
      evidenceQuote:
        "ritual appears in Quintessential Divination and Arcane Arts",
    });
    const scaffold = inventoryDeterministicMentions([source]);
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      config: { COVERAGE_CLAIM_DESIGNATION_MATCH: "1" },
    });
    expect(
      reconciled.find(
        (mention) =>
          mention.exactText === "Quintessential Divination and Arcane Arts",
      ),
    ).toMatchObject({
      disposition: "covered",
      reasonCode: "MATCHED_ACCEPTED_CLAIM",
    });
  });
});
