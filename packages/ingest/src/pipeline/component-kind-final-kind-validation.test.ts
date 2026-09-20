import { beforeEach, describe, expect, it, vi } from "vitest";
import "./identity-review-cache-mock";

vi.mock("./ollama", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ollama")>();
  return { ...actual, structuredChat: vi.fn() };
});

import {
  ComponentKindDecisionValidationError,
  reviewAcceptedIdentityComponentKinds,
} from "./component-kind-review";
import {
  componentKindPacket as component,
  componentKindPartition as partition,
  componentKindReviewTestConfig as config,
} from "./component-kind-review-test-support";
import { reviewedKindDecisionsFromComponentResult } from "./identity-review-kind";
import { modelOperationMaxRetries, structuredChat } from "./ollama";

beforeEach(() => {
  vi.mocked(structuredChat).mockReset();
});

describe("component kind final-kind normalization", () => {
  it.each([
    { kind: "unknown" as const, evidence: undefined },
    { kind: "place" as const, evidence: [] },
    { kind: "other" as const, evidence: undefined },
  ])(
    "derives evidence-free keep when final kind remains $kind",
    async ({ kind, evidence }) => {
      const packet = component({
        handle: `component:unchanged-${kind}`,
        referentHandle: `referent:unchanged-${kind}`,
        name: kind === "place" ? "Hound Pub" : "Anchor",
        sourceOrder: 1,
        targetText:
          kind === "place"
            ? "They met at Hound Pub."
            : "The journal mentioned Anchor.",
        priorOrInitialKind: kind,
      });
      vi.mocked(structuredChat).mockResolvedValue({
        kind,
        ...(evidence ? { evidence } : {}),
        rationale: "The source does not change the accepted kind.",
      });

      const result = await reviewAcceptedIdentityComponentKinds({
        config,
        partition: partition([packet]),
      });

      expect(result.decisions[0]).toMatchObject({
        disposition: "keep",
        kind,
        evidenceQuote: null,
        supportingEvidence: [],
      });
      expect(reviewedKindDecisionsFromComponentResult(result)[0]).toMatchObject(
        {
          kind,
          evidenceQuote: null,
          supportingEvidence: [],
        },
      );
    },
  );

  it.each([
    { kind: "place" as const, label: "omitted", evidence: undefined },
    { kind: "place" as const, label: "empty", evidence: [] },
    { kind: "other" as const, label: "omitted", evidence: undefined },
    { kind: "other" as const, label: "empty", evidence: [] },
  ])(
    "requires evidence when kind changes to $kind and evidence is $label",
    async ({ kind, evidence }) => {
      const packet = component({
        handle: "component:changed-without-evidence",
        referentHandle: "referent:changed-without-evidence",
        name: "Hound Pub",
        sourceOrder: 2,
        targetText: "They met at Hound Pub.",
      });
      vi.mocked(structuredChat).mockResolvedValue({
        kind,
        ...(evidence ? { evidence } : {}),
        rationale: `The final kind changes to ${kind}.`,
      });

      const error = await reviewAcceptedIdentityComponentKinds({
        config,
        partition: partition([packet]),
      }).catch((caught) => caught);

      expect(error).toBeInstanceOf(ComponentKindDecisionValidationError);
      expect(error).toMatchObject({ code: "CHANGED_KIND_EVIDENCE_REQUIRED" });
      expect(structuredChat).toHaveBeenCalledTimes(
        modelOperationMaxRetries + 1,
      );
      expect(
        vi.mocked(structuredChat).mock.calls.map((call) => call[3]?.seed),
      ).toEqual([42, 43, 44, 45]);
    },
  );

  it.each([true, false])("validates optional keep evidence (enabled=%s)", async (enabled) => {
    const packet = component({
      handle: "component:unchanged-with-evidence",
      referentHandle: "referent:unchanged-with-evidence",
      name: "Hound Pub",
      sourceOrder: 3,
      targetText: "They met at Hound Pub.",
      priorOrInitialKind: "place",
    });
    vi.mocked(structuredChat).mockResolvedValue({
      kind: "place",
      rationale: "The final kind remains place.",
      evidence: [
        {
          role: "primary",
          citationRef: "e0",
          exactQuote: "Hound Pub",
        },
      ],
    });

    const result = await reviewAcceptedIdentityComponentKinds({
      config: { ...config, COMPONENT_KIND_KEEP_EVIDENCE: enabled ? "1" : "0" },
      partition: partition([packet]),
    }).catch((caught) => caught);

    if (enabled) {
      expect(structuredChat).toHaveBeenCalledTimes(1);
      expect(result.decisions[0]).toMatchObject({
        disposition: "keep", kind: "place", evidenceQuote: null, supportingEvidence: [],
      });
    } else {
      expect(result).toBeInstanceOf(ComponentKindDecisionValidationError);
      expect(result).toMatchObject({ code: "UNCHANGED_KIND_EVIDENCE_FORBIDDEN" });
    }
  });

  it.each([
    { label: "wrong source", code: "EVIDENCE_PROVENANCE_INVALID", evidence: [{ role: "primary", citationRef: "foreign", exactQuote: "Hound Pub" }] },
    { label: "inexact quote", code: "EVIDENCE_NOT_EXACT", evidence: [{ role: "primary", citationRef: "e0", exactQuote: "Hound pub" }] },
    { label: "missing primary", code: "EVIDENCE_ROLE_CARDINALITY_INVALID", evidence: [{ role: "supporting", citationRef: "e0", exactQuote: "Hound Pub" }] },
    { label: "duplicate span", code: "EVIDENCE_DUPLICATE", evidence: [
      { role: "primary", citationRef: "e0", exactQuote: "Hound Pub" },
      { role: "supporting", citationRef: "e0", exactQuote: "Hound Pub" },
    ] },
  ])("still rejects $label on a keep", async ({ code, evidence }) => {
    const packet = component({
      handle: "component:keep-provenance", referentHandle: "r0", name: "Hound Pub",
      sourceOrder: 1, targetText: "They met at Hound Pub.", priorOrInitialKind: "place",
    });
    vi.mocked(structuredChat).mockResolvedValue({ kind: "place", evidence, rationale: "Unchanged." });
    await expect(reviewAcceptedIdentityComponentKinds({ config, partition: partition([packet]) }))
      .rejects.toMatchObject({ code });
  });

  it("accepts an evidenced change to other", async () => {
    const source =
      "Astronomers identified the Crimson Orb as the moon above their world.";
    const packet = component({
      handle: "component:celestial-other",
      referentHandle: "referent:celestial-other",
      name: "Crimson Orb",
      sourceOrder: 4,
      targetText: source,
    });
    vi.mocked(structuredChat).mockResolvedValue({
      kind: "other",
      evidence: [
        { role: "primary", citationRef: "e0", exactQuote: source },
      ],
      rationale: "The source establishes a celestial body.",
    });

    const result = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([packet]),
    });

    expect(result.decisions[0]).toMatchObject({
      disposition: "set",
      kind: "other",
      evidenceQuote: source,
    });
    expect(reviewedKindDecisionsFromComponentResult(result)[0]).toMatchObject({
      kind: "other",
      evidenceQuote: source,
    });
  });

  it.each([
    { label: "without evidence", evidence: undefined },
    {
      label: "despite evidence",
      evidence: [
        {
          role: "primary" as const,
          citationRef: "e0",
          exactQuote: "They met at Hound Pub.",
        },
      ],
    },
  ])("rejects a changed unknown final kind $label", async ({ evidence }) => {
    const packet = component({
      handle: "component:changed-unknown",
      referentHandle: "referent:changed-unknown",
      name: "Hound Pub",
      sourceOrder: 5,
      targetText: "They met at Hound Pub.",
      priorOrInitialKind: "place",
    });
    vi.mocked(structuredChat).mockResolvedValue({
      kind: "unknown",
      ...(evidence ? { evidence } : {}),
      rationale: "The returned final kind is unknown.",
    });

    const error = await reviewAcceptedIdentityComponentKinds({
      config,
      partition: partition([packet]),
    }).catch((caught) => caught);

    expect(error).toBeInstanceOf(ComponentKindDecisionValidationError);
    expect(error).toMatchObject({ code: "CHANGED_KIND_UNKNOWN" });
  });
});
