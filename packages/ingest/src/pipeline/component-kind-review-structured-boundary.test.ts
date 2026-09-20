import { afterEach, describe, expect, it, vi } from "vitest";
import "./identity-review-cache-mock";
import { reviewAcceptedIdentityComponentKinds } from "./component-kind-review";
import type { AcceptedComponentKindReviewPartition } from "./component-kind-review-contracts";
import { componentKindJointEvidenceInstruction } from "./component-kind-review-prompt";
import {
  componentKindPacket,
  componentKindPartition,
  componentKindSourceBlock,
} from "./component-kind-review-test-support";
import {
  focusedEvidencePairingRepairInstruction,
  focusedEvidenceUniqueVerbatimQuoteInstruction,
} from "./focused-evidence-contracts";
import { identityReviewTestConfig } from "./identity-review-test-support";

const text = "His father was a sergeant in the Imperial Army.";

const partition: AcceptedComponentKindReviewPartition = {
  status: "accepted",
  partitionHash: "partition:imperial-army",
  requiredComponents: [
    {
      partitionHash: "partition:imperial-army",
      componentHandle: "component:imperial-army",
      kindReviewHandle: "referent:imperial-army",
      identityRoot: {
        source: "new",
        reference: "candidate:imperial-army",
        preferredName: "Imperial Army",
      },
      priorOrInitialKind: "unknown",
      members: [
        {
          referentHandle: "referent:imperial-army",
          sourceOrder: 0,
          evidenceCandidateId: "candidate:imperial-army",
          designation: "Imperial Army",
          designationKind: "name",
          candidateKind: "organization",
          targetBlockId: "block:imperial-army",
          designationEvidenceQuote: "Imperial Army",
          sourceBlocks: [
            {
              blockId: "block:imperial-army",
              order: 0,
              text,
              startCodePoint: 0,
              endCodePoint: [...text].length,
            },
          ],
        },
      ],
    },
  ],
};

describe("component kind raw structured-output boundary", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("accepts one raw evidence citation without a repair call", async () => {
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const serializedFormat = JSON.stringify(body.format);
      expect(body.format).not.toHaveProperty("oneOf");
      expect(body.format.properties).not.toHaveProperty("disposition");
      expect(Object.keys(body.format.properties)).toEqual([
        "kind",
        "evidence",
        "rationale",
      ]);
      expect(body.format.required).toEqual(
        expect.arrayContaining(["kind", "rationale"]),
      );
      expect(body.format.required).not.toContain("evidence");
      const evidenceItems = body.format.properties.evidence.items;
      expect(Object.keys(evidenceItems?.properties ?? {})).toEqual([
        "role",
        "citationRef",
        "exactQuote",
      ]);
      expect(serializedFormat).toContain('"evidence"');
      expect(serializedFormat).toContain('"maxItems":9');
      expect(serializedFormat).not.toContain('"minItems"');
      expect(serializedFormat).not.toContain('"disposition"');
      expect(serializedFormat).not.toContain('"primaryEvidence"');
      expect(serializedFormat).not.toContain('"supportingEvidence"');
      expect(body.messages[0].content).toContain(serializedFormat);
      expect(body.messages[0].content).toContain(
        componentKindJointEvidenceInstruction,
      );
      const request = JSON.parse(body.messages[1].content);
      const citationRef = request.members[0].sourceBlocks[0].citationRef;
      return {
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: JSON.stringify({
              kind: "organization",
              evidence: [
                {
                  role: "primary",
                  citationRef,
                  exactQuote: "the Imperial Army",
                },
              ],
              rationale: "The exact source establishes an organization.",
            }),
          },
          done_reason: "stop",
          prompt_eval_count: 1,
          eval_count: 1,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await reviewAcceptedIdentityComponentKinds({
      config: identityReviewTestConfig,
      partition,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.decisions[0]).toMatchObject({
      disposition: "set",
      kind: "organization",
      evidenceQuote: "the Imperial Army",
      supportingEvidence: [],
      cacheHit: false,
    });
  });

  it("repairs a verbatim quote paired with the wrong source reference", async () => {
    const source =
      "They entered “Hound Pub”—the sailors’ refuge.\nLater, the doors closed.";
    const adjacent = componentKindSourceBlock(
      "block:empty-hallway",
      0,
      "The hallway was empty.",
    );
    const houndPub = componentKindPacket({
      handle: "component:unique-verbatim-quote",
      referentHandle: "referent:unique-verbatim-quote",
      name: "Hound Pub",
      sourceOrder: 1,
      targetText: source,
      candidateKind: "place",
      adjacentBlocks: [adjacent],
    });
    const requestBodies: Array<{
      messages: Array<{ role: string; content: string }>;
      options: { seed: number };
    }> = [];
    const invalidOutputs: Array<{
      content: string;
      error: unknown;
      repairAttempt: number;
      seed: number;
    }> = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      requestBodies.push(body);
      const request = JSON.parse(body.messages[1].content);
      const citationRef =
        request.members[0].sourceBlocks[requestBodies.length === 1 ? 0 : 1]
          .citationRef;
      return {
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: JSON.stringify({
              kind: "place",
              evidence: [{ role: "primary", citationRef, exactQuote: source }],
              rationale: "The source establishes a venue.",
            }),
          },
          done_reason: "stop",
          prompt_eval_count: 1,
          eval_count: 1,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await reviewAcceptedIdentityComponentKinds({
      config: identityReviewTestConfig,
      partition: componentKindPartition([houndPub]),
      onInvalidOutput: (event) => invalidOutputs.push(event),
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodies.map((body) => body.options.seed)).toEqual([42, 42]);
    expect(requestBodies[0]!.messages[0]!.content).toContain(
      focusedEvidenceUniqueVerbatimQuoteInstruction,
    );
    expect(requestBodies[1]!.messages.at(-1)!.content).toContain(
      "EVIDENCE_NOT_EXACT",
    );
    expect(requestBodies[1]!.messages.at(-1)!.content).toContain(
      focusedEvidencePairingRepairInstruction,
    );
    expect(invalidOutputs).toHaveLength(1);
    expect(invalidOutputs[0]).toMatchObject({
      repairAttempt: 0,
      seed: 42,
      error: { code: "EVIDENCE_NOT_EXACT" },
    });
    expect(invalidOutputs[0]!.content).toContain(
      '"exactQuote":"They entered “Hound Pub”',
    );
    expect(result.decisions[0]).toMatchObject({
      disposition: "set",
      kind: "place",
      evidenceQuote: source,
      supportingEvidence: [],
      cacheHit: false,
    });
  });

  it("projects support-primary-support while preserving support order", async () => {
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      const request = JSON.parse(body.messages[1].content);
      const citationRef = request.members[0].sourceBlocks[0].citationRef;
      return {
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: JSON.stringify({
              kind: "organization",
              evidence: [
                {
                  role: "supporting",
                  citationRef,
                  exactQuote: "His father",
                },
                {
                  role: "primary",
                  citationRef,
                  exactQuote: "the Imperial Army",
                },
                {
                  role: "supporting",
                  citationRef,
                  exactQuote: "a sergeant",
                },
              ],
              rationale: "The ordered exact source establishes an organization.",
            }),
          },
          done_reason: "stop",
          prompt_eval_count: 1,
          eval_count: 1,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await reviewAcceptedIdentityComponentKinds({
      config: identityReviewTestConfig,
      partition,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.decisions[0]).toMatchObject({
      disposition: "set",
      kind: "organization",
      evidenceQuote: "the Imperial Army",
      supportingEvidence: [
        {
          referentHandle: "referent:imperial-army",
          evidenceCandidateId: "candidate:imperial-army",
          blockId: "block:imperial-army",
          exactQuote: "His father",
        },
        {
          referentHandle: "referent:imperial-army",
          evidenceCandidateId: "candidate:imperial-army",
          blockId: "block:imperial-army",
          exactQuote: "a sergeant",
        },
      ],
      cacheHit: false,
    });
  });

  it("canonicalizes omitted evidence for a prior-specific unchanged kind", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        message: {
          role: "assistant",
          content: JSON.stringify({
            kind: "organization",
            rationale: "The accepted organization kind remains unchanged.",
          }),
        },
        done_reason: "stop",
        prompt_eval_count: 1,
        eval_count: 1,
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const priorSpecificPartition = {
      ...partition,
      requiredComponents: [
        {
          ...partition.requiredComponents[0]!,
          priorOrInitialKind: "organization" as const,
        },
      ],
    };

    const result = await reviewAcceptedIdentityComponentKinds({
      config: identityReviewTestConfig,
      partition: priorSpecificPartition,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.decisions[0]).toMatchObject({
      disposition: "keep",
      kind: "organization",
      evidenceQuote: null,
      supportingEvidence: [],
      cacheHit: false,
    });
  });

  it("repairs missing changed-kind evidence in-context with the same seed", async () => {
    const requestBodies: Array<{
      messages: Array<{ role: string; content: string }>;
      options: { seed: number };
    }> = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      requestBodies.push(body);
      const request = JSON.parse(body.messages[1].content);
      const citationRef = request.members[0].sourceBlocks[0].citationRef;
      const decision =
        requestBodies.length === 1
          ? {
              kind: "organization",
              rationale: "The final kind changes to organization.",
            }
          : {
              kind: "organization",
              evidence: [
                {
                  role: "primary",
                  citationRef,
                  exactQuote: "the Imperial Army",
                },
              ],
              rationale: "The citation establishes an organization.",
            };
      return {
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: JSON.stringify(decision),
          },
          done_reason: "stop",
          prompt_eval_count: 1,
          eval_count: 1,
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await reviewAcceptedIdentityComponentKinds({
      config: identityReviewTestConfig,
      partition,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestBodies.map((body) => body.options.seed)).toEqual([42, 42]);
    expect(requestBodies[1]!.messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(requestBodies[1]!.messages.at(-1)!.content).toContain(
      "CHANGED_KIND_EVIDENCE_REQUIRED",
    );
    expect(result.decisions[0]).toMatchObject({
      disposition: "set",
      kind: "organization",
      evidenceQuote: "the Imperial Army",
      supportingEvidence: [],
      cacheHit: false,
    });
  });

  it.each([
    {
      label: "evidence on an unchanged kind",
      priorOrInitialKind: "organization" as const,
      code: "UNCHANGED_KIND_EVIDENCE_FORBIDDEN",
      first: (citationRef: string) => ({
        kind: "organization" as const,
        evidence: [
          {
            role: "primary" as const,
            citationRef,
            exactQuote: "the Imperial Army",
          },
        ],
        rationale: "The organization kind remains unchanged.",
      }),
      repaired: () => ({
        kind: "organization" as const,
        rationale: "The organization kind remains unchanged.",
      }),
      expectedDisposition: "keep" as const,
    },
    {
      label: "a changed unknown kind",
      priorOrInitialKind: "organization" as const,
      code: "CHANGED_KIND_UNKNOWN",
      first: (_citationRef: string) => ({
        kind: "unknown" as const,
        rationale: "The response changed an established kind to unknown.",
      }),
      repaired: (_citationRef: string) => ({
        kind: "organization" as const,
        rationale: "The accepted organization kind remains unchanged.",
      }),
      expectedDisposition: "keep" as const,
    },
  ])(
    "repairs $label in-context with the same seed",
    async ({ priorOrInitialKind, code, first, repaired, expectedDisposition }) => {
      const requestBodies: Array<{
        messages: Array<{ role: string; content: string }>;
        options: { seed: number };
      }> = [];
      const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        requestBodies.push(body);
        const request = JSON.parse(body.messages[1].content);
        const citationRef = request.members[0].sourceBlocks[0].citationRef;
        return {
          ok: true,
          json: async () => ({
            message: {
              role: "assistant",
              content: JSON.stringify(
                requestBodies.length === 1
                  ? first(citationRef)
                  : repaired(citationRef),
              ),
            },
            done_reason: "stop",
            prompt_eval_count: 1,
            eval_count: 1,
          }),
        };
      });
      vi.stubGlobal("fetch", fetchMock);
      const controlledPartition = {
        ...partition,
        requiredComponents: [
          { ...partition.requiredComponents[0]!, priorOrInitialKind },
        ],
      };

      const result = await reviewAcceptedIdentityComponentKinds({
        config: { ...identityReviewTestConfig, COMPONENT_KIND_KEEP_EVIDENCE: "0" },
        partition: controlledPartition,
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(requestBodies.map((body) => body.options.seed)).toEqual([42, 42]);
      expect(requestBodies[1]!.messages.at(-1)!.content).toContain(code);
      expect(result.decisions[0]).toMatchObject({
        disposition: expectedDisposition,
        kind: "organization",
      });
    },
  );
});
