import { describe, expect, it } from "vitest";
import type { SourceBlock } from "../epub/contracts";
import type { ExtractionOutput } from "./contracts";
import {
  inventoryDeterministicMentions,
  reconcileMentionCoverage,
  selectReferentCoverageGaps,
  selectTargetedCoverageGaps,
} from "./coverage";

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

describe("chapter coverage scaffold", () => {
  it("covers only the reviewed occurrence, not other words in its evidence or another use of its wording", () => {
    const first = block("Captain greeted Mara.");
    const second = { ...block("Captain waited elsewhere."), id: "block-2", order: 1 };
    const sources = [first, second];
    const reconciled = reconcileMentionCoverage({
      blocks: sources, scaffold: inventoryDeterministicMentions(sources), output: emptyOutput(), priorReferences: [],
      resolvedMentions: [{ candidateId: "contextual:captain", text: "Captain", blockId: first.id, evidenceQuote: first.text }],
    });
    expect(reconciled.find(m => m.detector === "deterministic_capitalized" && m.blockId === first.id && m.exactText === "Captain")).toMatchObject({ disposition: "covered", candidateIds: ["contextual:captain"] });
    expect(reconciled.find(m => m.exactText === "Mara")).toMatchObject({ disposition: "unresolved" });
    expect(reconciled.find(m => m.blockId === second.id && m.exactText === "Captain")).toMatchObject({ disposition: "unresolved" });
  });

  it("does not guess which repeated expression an occurrence binding covered", () => {
    const source = block("Captain greeted Captain.");
    const scaffold = inventoryDeterministicMentions([source]);
    const reconciled = reconcileMentionCoverage({
      blocks: [source], scaffold, output: emptyOutput(), priorReferences: [],
      resolvedMentions: [{ candidateId: "contextual:captain", text: "Captain", blockId: source.id, evidenceQuote: source.text }],
    });
    expect(reconciled).toEqual(scaffold);
  });

  it("inventories lookup-shaped capitalized spans without making facts", () => {
    const mentions = inventoryDeterministicMentions([
      block("He greeted Benson Moretti near Khoy University."),
    ]);
    expect(
      mentions.map((mention) => [
        mention.exactText,
        mention.disposition,
      ]),
    ).toEqual([
      ["He", "excluded"],
      ["Benson Moretti", "unresolved"],
      ["Khoy University", "unresolved"],
    ]);
  });

  it("reconciles exact accepted names while retaining unresolved gaps", () => {
    const source = block(
      "Benson Moretti placed the Brass Revolver on the desk.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    const output = emptyOutput();
    output.entities.push({
      candidateId: "entity:benson",
      ref: "new:benson",
      preferredName: "Benson Moretti",
      kind: "person",
      blockId: source.id,
      evidenceQuote: "Benson Moretti placed the Brass Revolver on the desk.",
    });
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
    });
    expect(
      reconciled.find(
        (mention) =>
          mention.detector === "deterministic_capitalized" &&
          mention.exactText === "Benson Moretti",
      ),
    ).toMatchObject({
      disposition: "covered",
      reasonCode: "MATCHED_ACCEPTED_NAME",
      candidateIds: ["entity:benson"],
    });
    expect(
      reconciled.find(
        (mention) =>
          mention.detector === "deterministic_capitalized" &&
          mention.exactText === "Brass Revolver",
      ),
    ).toMatchObject({
      disposition: "unresolved",
      reasonCode: "AWAITING_EXTRACTION_COVERAGE",
    });
  });

  it("turns unresolved mention cues into bounded referent-recall work", () => {
    const source = block(
      "Later, Mara carried the Field Manual into the archive.",
    );
    const scaffold = inventoryDeterministicMentions([source]);

    expect(
      selectReferentCoverageGaps({
        blocks: [source],
        scaffold,
      }).map((gap) => gap.exactText),
    ).toEqual(["Later", "Mara", "Field Manual"]);
  });

  it("records explicit no-referent decisions without hiding unadjudicated gaps", () => {
    const source = block(
      "Mara carried the Field Manual into the archive.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    const gaps = selectReferentCoverageGaps({
      blocks: [source],
      scaffold,
    });
    const maraGap = gaps.find((gap) => gap.exactText === "Mara");
    expect(maraGap).toBeDefined();

    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output: emptyOutput(),
      priorReferences: [],
      referentGaps: gaps,
      noDurableReferentGapIds: [maraGap!.gapId],
    });

    expect(
      reconciled.find((mention) => mention.exactText === "Mara"),
    ).toMatchObject({
      disposition: "excluded",
      reasonCode: "REFERENT_RECALL_NO_DURABLE_REFERENT",
    });
    expect(
      reconciled.find(
        (mention) => mention.exactText === "Field Manual",
      ),
    ).toMatchObject({
      disposition: "unresolved",
      reasonCode: "REFERENT_RECALL_UNRESOLVED",
    });
  });

  it("covers every same-surface occurrence of a validated name", () => {
    const source = block(
      "Benson Moretti arrived. Later, Benson Moretti spoke.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    const output = emptyOutput();
    output.entities.push({
      candidateId: "entity:benson",
      ref: "new:benson",
      preferredName: "Benson Moretti",
      kind: "person",
      blockId: source.id,
      evidenceQuote: "Benson Moretti arrived.",
    });
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
    });
    expect(
      reconciled.filter(
        (mention) =>
          mention.detector === "deterministic_capitalized" &&
          mention.exactText === "Benson Moretti" &&
          mention.disposition === "covered",
      ),
    ).toHaveLength(2);
  });

  it("does not join a capitalized phrase across sentence punctuation", () => {
    const mentions = inventoryDeterministicMentions([
      block("The Southern Continent. The archive remained closed."),
    ]);
    expect(mentions.map((mention) => mention.exactText)).not.toContain(
      "Southern Continent The",
    );
  });

  it("treats a possessive suffix as grammar rather than part of a name", () => {
    const mentions = inventoryDeterministicMentions([
      block("Oren challenged the Orvale Kingdom’s authority."),
    ]);
    expect(
      mentions.find(
        (mention) => mention.exactText === "Orvale Kingdom",
      ),
    ).toMatchObject({
      normalizedText: "orvale kingdom",
      disposition: "unresolved",
    });
  });

  it("requires a typed designation candidate to match an accepted name, not prose alone", () => {
    const source = block(
      "Oren challenged the Orvale Kingdom’s authority.",
    );
    const [capitalized] = inventoryDeterministicMentions([source]).filter(
      (mention) => mention.exactText === "Orvale Kingdom",
    );
    expect(capitalized).toBeDefined();
    const typedCandidate = {
      ...capitalized!,
      detector: "corpus_candidate" as const,
      reasonCode: "TYPED_DESIGNATION_CANDIDATE",
    };
    const output = emptyOutput();
    output.observations.push({
      candidateId: "observation:polity",
      entityRef: "known:oren",
      readerText:
        "Oren challenged the Orvale Kingdom's authority.",
      importance: "notable",
      epistemicStatus: "confirmed",
      confidence: 1,
      blockId: source.id,
      evidenceQuote:
        "Oren challenged the Orvale Kingdom’s authority.",
    });

    expect(
      reconcileMentionCoverage({
        blocks: [source],
        scaffold: [typedCandidate],
        output,
        priorReferences: [],
      })[0],
    ).toMatchObject({
      disposition: "unresolved",
      reasonCode: "TYPED_DESIGNATION_CANDIDATE",
    });
  });

  it("turns a shortened current designation into bounded claim-recall work", () => {
    const source = block(
      "The ritual appears in Quintessential Divination and Arcane Arts.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    expect(
      selectTargetedCoverageGaps({
        blocks: [source],
        scaffold,
        registry: [
          {
            ref: "current:5",
            preferredName:
              "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
          },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        kind: "unresolved_partial_designation",
        required: true,
        blockId: source.id,
        exactText: "Quintessential Divination and Arcane Arts",
        candidateRefs: [
          {
            ref: "current:5",
            preferredName:
              "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
          },
        ],
      }),
    ]);
  });

  it("recalls context for a recognized entity occurrence without making it a blocker", () => {
    const source = block(
      "Mara bought the Field Manual of Lantern Orientation at the old market.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    const recognized = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output: {
        ...emptyOutput(),
        entities: [
          {
            candidateId: "entity:manual",
            ref: "new:manual",
            preferredName: "Field Manual of Lantern Orientation",
            kind: "document",
            blockId: source.id,
            evidenceQuote: "Field Manual of Lantern Orientation",
          },
        ],
      },
      priorReferences: [],
    });
    expect(
      selectTargetedCoverageGaps({
        blocks: [source],
        scaffold: recognized,
        registry: [
          {
            ref: "new:manual",
            preferredName: "Field Manual of Lantern Orientation",
          },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        kind: "known_entity_occurrence",
        required: false,
        exactText: "Field Manual of Lantern Orientation",
      }),
    ]);
  });

  it("does not turn an incidental full-name occurrence into required work", () => {
    const source = block(
      "Zhou Mingrui looked at the empty cartridge shell.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    expect(
      selectTargetedCoverageGaps({
        blocks: [source],
        scaffold,
        registry: [
          {
            ref: "known:zhou",
            preferredName: "Zhou Mingrui",
          },
        ],
      }),
    ).toEqual([
      expect.objectContaining({
        kind: "known_entity_occurrence",
        required: false,
        exactText: "Zhou Mingrui",
      }),
    ]);
  });

  it("covers a source mention only when an accepted claim both cites and names it", () => {
    const source = block(
      "The ritual appears in Quintessential Divination and Arcane Arts.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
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
    const gaps = selectTargetedCoverageGaps({
      blocks: [source],
      scaffold,
      registry: [
        {
          ref: "new:book",
          preferredName:
            "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
        },
      ],
    });
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output,
      priorReferences: [],
      targetedGaps: gaps,
    });
    expect(
      reconciled.find(
        (mention) =>
          mention.detector === "deterministic_capitalized" &&
          mention.exactText ===
            "Quintessential Divination and Arcane Arts",
      ),
    ).toMatchObject({
      disposition: "covered",
      reasonCode: "MATCHED_ACCEPTED_CLAIM",
      candidateIds: ["relationship:ritual-book"],
    });
  });

  it("keeps a targeted gap unresolved when no accepted claim accounts for it", () => {
    const source = block(
      "The ritual appears in Quintessential Divination and Arcane Arts.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    const gaps = selectTargetedCoverageGaps({
      blocks: [source],
      scaffold,
      registry: [
        {
          ref: "new:book",
          preferredName:
            "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
        },
      ],
    });
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output: emptyOutput(),
      priorReferences: [],
      targetedGaps: gaps,
    });
    expect(
      reconciled.find(
        (mention) =>
          mention.detector === "deterministic_capitalized" &&
          mention.exactText ===
            "Quintessential Divination and Arcane Arts",
      ),
    ).toMatchObject({
      disposition: "unresolved",
      reasonCode: "TARGETED_GLEANING_UNRESOLVED",
    });
  });

  it("records an explicit no-material-claim adjudication without hiding silent misses", () => {
    const source = block(
      "He glanced at Quintessential Divination and Arcane Arts.",
    );
    const scaffold = inventoryDeterministicMentions([source]);
    const gaps = selectTargetedCoverageGaps({
      blocks: [source],
      scaffold,
      registry: [
        {
          ref: "new:book",
          preferredName:
            "Quintessential Divination and Arcane Arts of the Qin and Han Dynasty",
        },
      ],
    });
    const reconciled = reconcileMentionCoverage({
      blocks: [source],
      scaffold,
      output: emptyOutput(),
      priorReferences: [],
      targetedGaps: gaps,
      noMaterialClaimGapIds: [gaps[0]!.gapId],
    });
    expect(
      reconciled.find(
        (mention) =>
          mention.exactText ===
          "Quintessential Divination and Arcane Arts",
      ),
    ).toMatchObject({
      disposition: "excluded",
      reasonCode: "TARGETED_GLEANING_NO_MATERIAL_CLAIM",
    });
  });

});
