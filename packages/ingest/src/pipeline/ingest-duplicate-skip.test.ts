import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import type { ExtractionOutput } from "./contracts";
import {
  publishDuplicateSkipEnabled,
  skipByteIdenticalDuplicateClaims,
} from "./ingest";

/**
 * Publication-boundary byte-identical duplicate skip (PUBLISH_DUPLICATE_SKIP).
 * Evidence base: 6 verified identical-span duplicate pairs in the ch1-3 corpus
 * audit — obs+struct and obs+obs pairs with byte-identical reader_text on the
 * same evidence span and the same bound entity. The targeted-gleaning mandate
 * that a relationship edge coexists with an observation paraphrasing it is
 * legitimate and must survive. The duplicate key carries the claim SHAPE, not
 * just the text: relationship predicate + durability with ordered endpoints
 * (different predicates and asymmetric directions never collapse), and
 * structured-detail content fields (a struct row with real
 * detailKind/amount/unit/position is never absorbed by a text-identical
 * observation; only the contentless 'other'/null shape is).
 */

type PersistedBlock = SourceBlock & { databaseId: string };

const block = (text: string): PersistedBlock => ({
  id: "block-1",
  databaseId: "db-block-1",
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

const observation = (
  candidateId: string,
  entityRef: string,
  readerText: string,
  evidenceQuote: string,
  blockId = "block-1",
): ExtractionOutput["observations"][number] => ({
  candidateId,
  entityRef,
  readerText,
  importance: "notable",
  epistemicStatus: "observed",
  confidence: 1,
  blockId,
  evidenceQuote,
});

const relationship = (
  candidateId: string,
  subjectRef: string,
  objectRef: string,
  readerText: string,
  evidenceQuote: string,
  predicate = "supports_dreams_of",
): ExtractionOutput["relationships"][number] => ({
  candidateId,
  subjectRef,
  predicate,
  objectRef,
  readerText,
  importance: "notable",
  epistemicStatus: "observed",
  confidence: 1,
  blockId: "block-1",
  evidenceQuote,
});

const detail = (
  candidateId: string,
  subjectRef: string,
  relatedRef: string | null,
  readerText: string,
  evidenceQuote: string,
): ExtractionOutput["details"][number] => ({
  candidateId,
  subjectRef,
  relatedRef,
  detailKind: "other",
  position: null,
  amount: null,
  unit: null,
  readerText,
  importance: "notable",
  epistemicStatus: "observed",
  confidence: 1,
  blockId: "block-1",
  evidenceQuote,
});

const refToEntityId = new Map([
  ["receipt:mother", "entity-mother"],
  ["receipt:benson", "entity-benson"],
  ["receipt:melissa", "entity-melissa"],
]);

describe("skipByteIdenticalDuplicateClaims", () => {
  const source = block(
    "His mother was a devotee of the Evernight Goddess. Benson supported his sister's dreams before the sermon ended.",
  );

  it("skips the audited obs+struct shape: byte-identical reader_text, span, and bound entity set", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:devotee",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    output.details.push(
      detail(
        "detail:devotee",
        "receipt:mother",
        null,
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.observations).toHaveLength(1);
    expect(result.output.details).toHaveLength(0);
    expect(result.skipped).toEqual([
      {
        keptClaimKind: "observation",
        keptCandidateId: "observation:devotee",
        skippedClaimKind: "structured_detail",
        skippedCandidateId: "detail:devotee",
      },
    ]);
  });

  it("keeps the targeted-gleaning obs+rel coexistence: the edge binds both endpoints", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:dreams",
        "receipt:benson",
        "Benson supports Melissa's dreams.",
        "Benson supported his sister's dreams",
      ),
    );
    output.relationships.push(
      relationship(
        "relationship:dreams",
        "receipt:benson",
        "receipt:melissa",
        "Benson supports Melissa's dreams.",
        "Benson supported his sister's dreams",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    // Byte-identical reader text and span, but the bound entity sets differ
    // ({Benson} vs {Benson, Melissa}) — the mandated coexistence survives.
    expect(result.output.observations).toHaveLength(1);
    expect(result.output.relationships).toHaveLength(1);
    expect(result.skipped).toEqual([]);
  });

  it("skips a same-table byte-identical pair, keeping the first-inserted claim", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:first",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
      observation(
        "observation:second",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(
      result.output.observations.map((claim) => claim.candidateId),
    ).toEqual(["observation:first"]);
    expect(result.skipped).toEqual([
      {
        keptClaimKind: "observation",
        keptCandidateId: "observation:first",
        skippedClaimKind: "observation",
        skippedCandidateId: "observation:second",
      },
    ]);
  });

  it("judges byte-identity on the normalized reader text (case and punctuation collapse)", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:devotee",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    output.details.push(
      detail(
        "detail:devotee",
        "receipt:mother",
        null,
        "The mother is a devotee of the Evernight Goddess",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    expect(
      skipByteIdenticalDuplicateClaims({
        output,
        blocks: [source],
        refToEntityId,
      }).skipped,
    ).toHaveLength(1);
  });

  it("never touches a paraphrase: different reader text on the same span survives", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:devotee",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    output.details.push(
      detail(
        "detail:devotee-paraphrase",
        "receipt:mother",
        null,
        "The mother is a devout believer of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.details).toHaveLength(1);
    expect(result.skipped).toEqual([]);
  });

  it("never touches identical reader text on a different evidence span", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:devotee",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
      observation(
        "observation:devotee-elsewhere",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "before the sermon ended",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.observations).toHaveLength(2);
    expect(result.skipped).toEqual([]);
  });

  it("keeps a same-text same-span relationship pair whose predicates differ (claim-shape key)", () => {
    const output = emptyOutput();
    output.relationships.push(
      relationship(
        "relationship:elder-brother",
        "receipt:benson",
        "receipt:melissa",
        "Benson is Melissa's elder brother.",
        "Benson supported his sister's dreams",
        "elder_brother_of",
      ),
      relationship(
        "relationship:sibling",
        "receipt:benson",
        "receipt:melissa",
        "Benson is Melissa's elder brother.",
        "Benson supported his sister's dreams",
        "sibling_of",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.relationships).toHaveLength(2);
    expect(result.skipped).toEqual([]);
  });

  it("keeps an A->B vs B->A pair of an asymmetric predicate (ordered endpoints)", () => {
    const output = emptyOutput();
    output.relationships.push(
      relationship(
        "relationship:benson-melissa",
        "receipt:benson",
        "receipt:melissa",
        "Benson is Melissa's elder brother.",
        "Benson supported his sister's dreams",
        "elder_brother_of",
      ),
      relationship(
        "relationship:melissa-benson",
        "receipt:melissa",
        "receipt:benson",
        "Benson is Melissa's elder brother.",
        "Benson supported his sister's dreams",
        "elder_brother_of",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.relationships).toHaveLength(2);
    expect(result.skipped).toEqual([]);
  });

  it("still skips a fully byte-identical relationship pair (same predicate, same direction)", () => {
    const output = emptyOutput();
    output.relationships.push(
      relationship(
        "relationship:first",
        "receipt:benson",
        "receipt:melissa",
        "Benson supports Melissa's dreams.",
        "Benson supported his sister's dreams",
      ),
      relationship(
        "relationship:second",
        "receipt:benson",
        "receipt:melissa",
        "Benson supports Melissa's dreams.",
        "Benson supported his sister's dreams",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(
      result.output.relationships.map((claim) => claim.candidateId),
    ).toEqual(["relationship:first"]);
    expect(result.skipped).toHaveLength(1);
  });

  it("keeps a text-identical obs+struct pair when the struct row carries real typed content", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:fees",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    output.details.push({
      ...detail(
        "detail:fees",
        "receipt:mother",
        null,
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
      // Real structured knowledge the observation row does not carry.
      detailKind: "possession",
      amount: "9",
      unit: "pence",
    });
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.observations).toHaveLength(1);
    expect(result.output.details).toHaveLength(1);
    expect(result.skipped).toEqual([]);
  });

  it("never touches identical text bound to a different entity", () => {
    const output = emptyOutput();
    output.observations.push(
      observation(
        "observation:on-mother",
        "receipt:mother",
        "The household relies on nine pence a week.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
      observation(
        "observation:on-benson",
        "receipt:benson",
        "The household relies on nine pence a week.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.observations).toHaveLength(2);
    expect(result.skipped).toEqual([]);
  });

  it("fails open when a span or reference cannot be resolved, preserving the existing error paths", () => {
    const output = emptyOutput();
    // Unresolvable ref: not in refToEntityId.
    output.observations.push(
      observation(
        "observation:unmapped-1",
        "receipt:unknown",
        "The mother is a devotee.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
      observation(
        "observation:unmapped-2",
        "receipt:unknown",
        "The mother is a devotee.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
      // Unlocatable quote: not present in the block.
      observation(
        "observation:unlocatable-1",
        "receipt:mother",
        "The mother is a devotee.",
        "quote that does not exist in the block",
      ),
      observation(
        "observation:unlocatable-2",
        "receipt:mother",
        "The mother is a devotee.",
        "quote that does not exist in the block",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.observations).toHaveLength(4);
    expect(result.skipped).toEqual([]);
  });

  it("dedups within one chapter batch across all three sibling tables through the resolved entity, not the ref spelling", () => {
    const output = emptyOutput();
    const aliasedRefs = new Map([
      ...refToEntityId,
      // Two different receipts resolving to the same prior entity.
      ["receipt:mother-again", "entity-mother"],
    ]);
    output.observations.push(
      observation(
        "observation:devotee",
        "receipt:mother",
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    output.details.push(
      detail(
        "detail:devotee",
        "receipt:mother-again",
        null,
        "The mother is a devotee of the Evernight Goddess.",
        "His mother was a devotee of the Evernight Goddess.",
      ),
    );
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId: aliasedRefs,
    });
    expect(result.output.details).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
  });

  it("leaves entities and aliases untouched", () => {
    const output = emptyOutput();
    output.entities.push({
      candidateId: "entity:benson",
      ref: "new:benson",
      preferredName: "Benson",
      kind: "person",
      blockId: source.id,
      evidenceQuote: "Benson supported his sister's dreams",
    });
    output.aliases.push({
      candidateId: "alias:benson",
      entityRef: "new:benson",
      name: "Benson Moretti",
      nameKind: "name",
      blockId: source.id,
      evidenceQuote: "before the sermon ended",
    });
    const result = skipByteIdenticalDuplicateClaims({
      output,
      blocks: [source],
      refToEntityId,
    });
    expect(result.output.entities).toBe(output.entities);
    expect(result.output.aliases).toBe(output.aliases);
  });
});

describe("publishDuplicateSkipEnabled", () => {
  const environmentFlag = "PUBLISH_DUPLICATE_SKIP";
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

  const config = (value?: string) =>
    ({ PUBLISH_DUPLICATE_SKIP: value }) as unknown as IngestionConfig;

  it("defaults ON when the flag is absent everywhere", () => {
    expect(publishDuplicateSkipEnabled(config(undefined))).toBe(true);
  });

  it('config "0" restores the previous publish-everything behavior', () => {
    expect(publishDuplicateSkipEnabled(config("0"))).toBe(false);
  });

  it('config "1" keeps the skip active', () => {
    expect(publishDuplicateSkipEnabled(config("1"))).toBe(true);
  });

  it('falls back to the environment when config carries no value ("0" restores)', () => {
    process.env[environmentFlag] = "0";
    expect(publishDuplicateSkipEnabled(config(undefined))).toBe(false);
  });
});
