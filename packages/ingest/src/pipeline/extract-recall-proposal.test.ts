import { afterEach, describe, expect, it, vi } from "vitest";
import {
  reportUnaccountedRecallProposals,
  unaccountedReferentProposals,
} from "./extract.ts";

/**
 * Recall-proposal correspondence TELEMETRY (EXTRACT_RECALL_PROPOSAL_VERIFIED;
 * "0" silences it). DEMOTED from wire-schema enforcement by the 2026-08
 * replay battery: enforcement failed 0/3 (over-captured sentence-initial
 * census gap strings can never be accounted by a well-formed candidate, so
 * the repair ladder exhausted terminally and the whole recall pass degraded
 * to empty), and the byte-proven ch3 cache contradicts the enforcement
 * premise — both ch3 recall responses DID emit a well-formed Melissa
 * candidate; the drops were downstream and deterministic
 * (EXTRACT_EVIDENCE_FIRST_OCCURRENCE / EXTRACT_REF_COLLISION_KEEP_VALID).
 *
 * What these tests pin now: the correspondence predicate itself (mechanical
 * string correspondence, coverage.ts normalizeMention on both sides) and the
 * telemetry contract — a bad shape LOGS one
 * {stage:"recall_proposal_unaccounted"} line per unaccounted gap and PASSES
 * (never throws, never repairs); "0" silences the telemetry.
 */

const gaps = [
  {
    gapId: "gap:b31:melissa",
    blockId: "b31",
    startCodePoint: 0,
    endCodePoint: 7,
    exactText: "Melissa",
    normalizedText: "melissa",
  },
];

const proposedResolution = {
  gapId: "gap:b31:melissa",
  disposition: "referent_proposed",
  rationale: "Melissa is a named person",
};

const output = (overrides: {
  entities?: unknown[];
  aliases?: unknown[];
  gapResolutions?: unknown[];
}) => ({
  entities: overrides.entities ?? [],
  aliases: overrides.aliases ?? [],
  gapResolutions: overrides.gapResolutions ?? [],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EXTRACT_RECALL_PROPOSAL_VERIFIED correspondence telemetry", () => {
  it("logs the exact telemetry shape for a referent_proposed gap with no accounting candidate — and passes", () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const badShape = output({ gapResolutions: [proposedResolution] });
    // The former enforcement threw here; telemetry must never throw and
    // never mutate — the accepted output is used as-is downstream.
    expect(() =>
      reportUnaccountedRecallProposals(
        {},
        { chapter: 3, window: 0 },
        badShape,
        gaps,
      ),
    ).not.toThrow();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(errorSpy.mock.calls[0]?.[0] as string)).toEqual({
      stage: "recall_proposal_unaccounted",
      chapter: 3,
      window: 0,
      gapId: "gap:b31:melissa",
      mentionText: "Melissa",
    });
  });

  it('flag "0" silences the telemetry entirely', () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    reportUnaccountedRecallProposals(
      { EXTRACT_RECALL_PROPOSAL_VERIFIED: "0" },
      { chapter: 3, window: 0 },
      output({ gapResolutions: [proposedResolution] }),
      gaps,
    );
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("logs nothing for an accounted proposal (normalized preferredName equality)", () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    reportUnaccountedRecallProposals(
      {},
      { chapter: 3, window: 1 },
      output({
        entities: [
          {
            candidateId: "recall:melissa",
            ref: "new:melissa",
            preferredName: "Melissa",
            kind: "person",
            blockId: "b31",
            evidenceQuote: "her sister",
          },
        ],
        gapResolutions: [proposedResolution],
      }),
      gaps,
    );
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it("accounts a proposal through an alias-row name match", () => {
    expect(
      unaccountedReferentProposals(
        output({
          entities: [
            {
              candidateId: "recall:sister",
              ref: "new:sister",
              preferredName: "Klein's younger sister",
              kind: "person",
              blockId: "b31",
              evidenceQuote: "his sister",
            },
          ],
          aliases: [
            {
              candidateId: "recall:sister-name",
              entityRef: "new:sister",
              name: "Melissa",
              nameKind: "name",
              blockId: "b31",
              evidenceQuote: "her sister",
            },
          ],
          gapResolutions: [proposedResolution],
        }),
        gaps,
      ),
    ).toEqual([]);
  });

  it("accounts a proposal whose candidate evidenceQuote contains the gap mention (token-boundary, normalized)", () => {
    expect(
      unaccountedReferentProposals(
        output({
          entities: [
            {
              candidateId: "recall:sister",
              ref: "new:sister",
              preferredName: "Klein's younger sister",
              kind: "person",
              blockId: "b31",
              // Possessive + smart quote both collapse under normalizeMention.
              evidenceQuote: "“Melissa’s schooling costs nine pence a week.”",
            },
          ],
          gapResolutions: [proposedResolution],
        }),
        gaps,
      ),
    ).toEqual([]);
  });

  it("requires no candidate for a no_durable_referent adjudication", () => {
    expect(
      unaccountedReferentProposals(
        output({
          gapResolutions: [
            {
              gapId: "gap:b31:melissa",
              disposition: "no_durable_referent",
              rationale: "sentence framing only",
            },
          ],
        }),
        gaps,
      ),
    ).toEqual([]);
  });

  it("does not match a candidate that merely shares a substring inside a token", () => {
    expect(
      unaccountedReferentProposals(
        output({
          entities: [
            {
              preferredName: "Melissande",
              evidenceQuote: "Melissande curtsied.",
            },
          ],
          gapResolutions: [proposedResolution],
        }),
        gaps,
      ),
    ).toEqual([
      { gapId: "gap:b31:melissa", mentionText: "Melissa" },
    ]);
  });

  it("reads tolerant-parse output defensively: unreadable fields cannot prove correspondence but never crash", () => {
    expect(
      unaccountedReferentProposals(
        output({
          entities: [null, 7, { preferredName: 42, evidenceQuote: null }],
          aliases: [{ name: 13 }],
          gapResolutions: [proposedResolution, null, { disposition: 3 }],
        }),
        gaps,
      ),
    ).toEqual([
      { gapId: "gap:b31:melissa", mentionText: "Melissa" },
    ]);
  });
});
