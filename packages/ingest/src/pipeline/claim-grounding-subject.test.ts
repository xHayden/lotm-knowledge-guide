import { describe, expect, it, vi } from "vitest";
import type { IngestionConfig } from "../config";
import {
  applyClaimGroundingGate,
  attestedDesignationsByRef,
  claimGroundingRepairSystemPrompt,
  claimGroundingSubjectAwareRepairSystemPrompt,
  claimGroundingSubjectCheckEnabled,
  claimGroundingSubjectMismatchReasonCode,
  claimGroundingSubjectVerdictBatchSchema,
  claimGroundingSubjectVerifierSystemPrompt,
  selectSubjectMismatchClaims,
  unresolvedClaimConfidenceCeiling,
  type GroundableClaim,
} from "./claim-grounding";
import type { ExtractionOutput } from "./contracts";

vi.mock("../lib/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/cache")>();
  return {
    ...actual,
    cachedJsonArtifact: async <Output>(input: {
      schema: { parse: (value: unknown) => Output };
      generate: () => Promise<Output>;
    }) => ({
      value: input.schema.parse(await input.generate()),
      cacheHit: false,
    }),
  };
});

// Attested designations mirroring the live corpus at the audited boundaries
// (knowledge.entity_names, read-only): Klein 48cd8688, Benson 881b0022
// ("Klein's elder brother" provisional from ch1), the mother 0b0c03d8,
// Melissa 88f8840c ("Melissa" name from ch2), the ritual 5ea17ae7.
const designationsByRef = new Map<string, readonly string[]>([
  ["prior:klein", ["Klein", "Klein Moretti", "Zhou Mingrui"]],
  ["prior:benson", ["Klein's elder brother", "Benson"]],
  ["prior:mother", ["Klein's mother", "their mother"]],
  ["prior:melissa", ["Melissa"]],
  ["prior:ritual", ["luck enhancement ritual"]],
]);

let sequence = 0;
function observation(
  readerText: string,
  boundRef: string,
  quote = readerText,
): GroundableClaim {
  sequence += 1;
  return {
    candidateId: `claim-${sequence}`,
    claimKind: "observation",
    readerText,
    evidenceQuote: quote,
    citedRefs: [boundRef],
    confidence: 1,
  };
}

function selected(claims: GroundableClaim[]) {
  return selectSubjectMismatchClaims({ claims, designationsByRef });
}

describe("inverse-binding router: audited positive class", () => {
  // The 9 published misbindings (exact reader_text bytes from
  // knowledge.observations; ids e8ae7b45, 383419ec, 7f06f180, a14086a7,
  // beb8b05c, f38ef449, c96d290c, dd3de65b, 5965ec96). Every row must route.
  const misboundRows: Array<[string, string]> = [
    [
      "Melissa's education was not completed through Sunday school classes offered by the Church of Evernight.",
      "prior:klein",
    ],
    ["Melissa's ambition is to become a steam mechanic.", "prior:klein"],
    [
      "Melissa's weekly school fees for Tingen Technical School are nine pence.",
      "prior:klein",
    ],
    [
      "Melissa has thin, slightly pale skin that remains lustrous.",
      "prior:klein",
    ],
    [
      "Melissa has a self-sewn bag for carrying books and stationery.",
      "prior:klein",
    ],
    ["Melissa has black hair.", "prior:klein"],
    [
      "Melissa owns a tattered veil cap that belonged to her mother.",
      "prior:mother",
    ],
    ["Melissa has talent in machinery.", "prior:benson"],
    ["Klein's elder brother supports the family.", "prior:klein"],
  ];

  it("routes all 9 audited misbound rows", () => {
    const claims = misboundRows.map(([readerText, boundRef]) =>
      observation(readerText, boundRef),
    );
    const selections = selected(claims);
    expect(selections.map((selection) => selection.claimIndex)).toEqual(
      claims.map((_, index) => index),
    );
  });

  it("routes the possessive lead on the named subject, not the bound entity", () => {
    const [selection] = selected([
      observation(
        "Melissa's ambition is to become a steam mechanic.",
        "prior:klein",
      ),
    ]);
    expect(selection).toMatchObject({
      claimIndex: 0,
      namedSubject: "Melissa",
      boundSubjectNames: ["Klein", "Klein Moretti", "Zhou Mingrui"],
    });
  });

  it("routes the relational-designation lead by longest match", () => {
    // "Klein" (bound) is a prefix inside the lead phrase; the longest attested
    // designation "Klein's elder brother" (Benson's) must win the match, and
    // the bound "Klein" occurrence inside that lead must not veto routing.
    const [selection] = selected([
      observation(
        "Klein's elder brother supports the family.",
        "prior:klein",
      ),
    ]);
    expect(selection).toMatchObject({
      claimIndex: 0,
      namedSubject: "Klein's elder brother",
    });
  });
});

describe("inverse-binding router: negative class and controls", () => {
  it("never routes a claim bound to the entity its text leads with", () => {
    expect(
      selected([
        observation("Melissa has black hair.", "prior:melissa"),
        observation(
          "Klein's elder brother works as a clerk at an import and export company.",
          "prior:benson",
        ),
        observation(
          "Zhou Mingrui attempted a luck enhancement ritual.",
          "prior:klein",
        ),
      ]),
    ).toEqual([]);
  });

  it("never routes a claim that names its bound entity after the lead", () => {
    // The ch2 legitimate row (dbc9414f): a suspicion ABOUT the ritual, bound
    // to the ritual, leading with the suspecting character's name.
    expect(
      selected([
        observation(
          "Zhou Mingrui suspects the luck enhancement ritual might be responsible for his transmigration.",
          "prior:ritual",
        ),
      ]),
    ).toEqual([]);
  });

  it("never routes a claim with no attested designation lead", () => {
    expect(
      selected([
        observation("The gas lamp includes a switch.", "prior:klein"),
        observation("A head wound can heal within forty minutes.", "prior:klein"),
      ]),
    ).toEqual([]);
  });

  it("never routes a relationship that leads with one of its endpoints", () => {
    sequence += 1;
    const relationship: GroundableClaim = {
      candidateId: `claim-${sequence}`,
      claimKind: "relationship",
      readerText: "Benson supports Melissa's dreams.",
      evidenceQuote: "supported his sister's dreams",
      citedRefs: ["prior:benson", "prior:melissa"],
      confidence: 1,
    };
    expect(
      selectSubjectMismatchClaims({
        claims: [relationship],
        designationsByRef,
      }),
    ).toEqual([]);
  });

  it("matches designations at word boundaries only", () => {
    // "Klein" must not match inside "Kleiner", so an unrelated lead does not
    // count as naming the bound entity.
    expect(
      selected([
        observation(
          "Melissa admired the Kleiner workshop.",
          "prior:klein",
        ),
      ]),
    ).toHaveLength(1);
  });
});

describe("attested designation index", () => {
  it("merges same-chapter entities, aliases of all kinds, and prior names", () => {
    const output = {
      entities: [
        {
          candidateId: "entity-1",
          ref: "new:oren",
          preferredName: "Mara's elder brother",
          kind: "person",
          nameKind: "provisional",
          blockId: "b1",
          evidenceQuote: "Mara's elder brother",
        },
      ],
      aliases: [
        {
          candidateId: "alias-1",
          entityRef: "new:oren",
          name: "Oren",
          nameKind: "name",
          blockId: "b1",
          evidenceQuote: "Oren",
        },
        {
          candidateId: "alias-2",
          entityRef: "new:oren",
          name: "Lantern Warden",
          nameKind: "title",
          blockId: "b1",
          evidenceQuote: "Lantern Warden",
        },
      ],
      observations: [],
      relationships: [],
      details: [],
    } as unknown as ExtractionOutput;
    expect(
      attestedDesignationsByRef(
        output,
        new Map([["prior:mara", ["Mara"]]]),
      ),
    ).toEqual(
      new Map([
        [
          "new:oren",
          ["Mara's elder brother", "Oren", "Lantern Warden"],
        ],
        ["prior:mara", ["Mara"]],
      ]),
    );
  });
});

describe("flag and prompt contracts", () => {
  it("defaults the subject check ON and honors the 0 arm", () => {
    expect(
      claimGroundingSubjectCheckEnabled({} as IngestionConfig),
    ).toBe(true);
    expect(
      claimGroundingSubjectCheckEnabled({
        CLAIM_GROUNDING_SUBJECT_CHECK: "1",
      } as unknown as IngestionConfig),
    ).toBe(true);
    expect(
      claimGroundingSubjectCheckEnabled({
        CLAIM_GROUNDING_SUBJECT_CHECK: "0",
      } as unknown as IngestionConfig),
    ).toBe(false);
  });

  it("keeps the legacy repair prompt byte-stable for the 0 arm", () => {
    // The amplifying clause stays in the legacy constant ONLY: flag-off cache
    // keys and model bytes must be identical to the prior build.
    expect(claimGroundingRepairSystemPrompt).toContain(
      "referring to subjects only with supplied subjectNames",
    );
    expect(claimGroundingRepairSystemPrompt).not.toContain(
      "grounds for rejection",
    );
  });

  it("rewords subject mismatch as rejection and preserves uncertainty", () => {
    expect(claimGroundingSubjectAwareRepairSystemPrompt).not.toContain(
      "referring to subjects only with supplied subjectNames",
    );
    expect(claimGroundingSubjectAwareRepairSystemPrompt).toContain(
      "A subject mismatch is grounds for rejection, not rewriting",
    );
    expect(claimGroundingSubjectAwareRepairSystemPrompt).toContain(
      "never substitute a subjectName for that name",
    );
    expect(claimGroundingSubjectAwareRepairSystemPrompt).toContain(
      "Preserve uncertainty exactly",
    );
  });

  it("presents the subject question neutrally with one example each way", () => {
    expect(claimGroundingSubjectVerifierSystemPrompt).toContain(
      "aboutBoundSubject true",
    );
    expect(claimGroundingSubjectVerifierSystemPrompt).toContain(
      "aboutBoundSubject false",
    );
    // Demonstration-namespace names only: corpus names in the prompt would
    // taint the replay battery for the audited rows.
    expect(claimGroundingSubjectVerifierSystemPrompt).not.toMatch(
      /Melissa|Klein|Zhou/u,
    );
  });

  it("coerces stringly subject verdicts", () => {
    expect(
      claimGroundingSubjectVerdictBatchSchema.parse({
        verdicts: [
          { claimIndex: 0, aboutBoundSubject: "true" },
          { claimIndex: 1, aboutBoundSubject: "no" },
        ],
      }),
    ).toEqual({
      verdicts: [
        { claimIndex: 0, aboutBoundSubject: true },
        { claimIndex: 1, aboutBoundSubject: false },
      ],
    });
  });
});

describe("gate wiring", () => {
  const baseConfig = {
    COMPONENT_REVIEW_OWNS_GROUNDING: "0",
    BOOK_SLUG: "claim-grounding-subject-test",
    BOOK_SOURCE: "claim-grounding-subject-test.epub",
    INGEST_TARGET_CHAPTER: 3,
    DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    SUPABASE_URL: "http://localhost:54321",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    OLLAMA_BASE_URL: "http://ollama.invalid",
    OLLAMA_EXTRACTION_MODEL: "gemma4-test",
    OLLAMA_VISION_MODEL: "vision-test",
    OLLAMA_EMBEDDING_MODEL: "embedding-test",
    OLLAMA_EMBEDDING_DIMENSIONS: 1024,
  } as IngestionConfig;

  // Quote covers "Melissa" byte-for-byte, exactly like the audited rows: the
  // forward (coverage) detector cannot fire, so only the subject channel can
  // see the misbinding.
  const output = {
    entities: [],
    aliases: [],
    observations: [
      {
        candidateId: "obs:ambition",
        entityRef: "prior:klein",
        readerText: "Melissa's ambition is to become a steam mechanic.",
        importance: "notable",
        epistemicStatus: "observed",
        confidence: 1,
        blockId: "b1",
        evidenceQuote:
          "Melissa's ambition is to become a steam mechanic.",
      },
      {
        candidateId: "obs:hair",
        entityRef: "prior:melissa",
        readerText: "Melissa has black hair.",
        importance: "minor",
        epistemicStatus: "observed",
        confidence: 1,
        blockId: "b1",
        evidenceQuote: "Melissa has black hair.",
      },
    ],
    relationships: [],
    details: [],
  } as unknown as ExtractionOutput;

  const priorNamesByRef = new Map<string, readonly string[]>([
    ["prior:klein", ["Klein", "Klein Moretti", "Zhou Mingrui"]],
    ["prior:melissa", ["Melissa"]],
  ]);

  it("retains legacy confidence clamping only under explicit rollback", async () => {
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(
          JSON.parse(String(init.body)) as Record<string, unknown>,
        );
        return {
          ok: true,
          json: async () => ({
            message: {
              role: "assistant",
              content: JSON.stringify({
                verdicts: [
                  { claimIndex: 0, aboutBoundSubject: false },
                ],
              }),
            },
            done_reason: "stop",
          }),
        };
      }),
    );
    try {
      const result = await applyClaimGroundingGate({
        config: { ...baseConfig, CLAIM_GROUNDING_BLOCK_UNRESOLVED: "0" },
        chapter: 3,
        output,
        priorNamesByRef,
      });
      expect(requests).toHaveLength(1);
      const messages = requests[0]!.messages as Array<{
        role: string;
        content: string;
      }>;
      // structuredChat appends its structured-output response contract to the
      // system message; the prompt itself must lead it verbatim.
      expect(
        messages[0]?.content.startsWith(
          claimGroundingSubjectVerifierSystemPrompt,
        ),
      ).toBe(true);
      const packet = JSON.parse(messages[1]!.content) as {
        claims: Array<Record<string, unknown>>;
      };
      expect(packet.claims).toHaveLength(1);
      expect(packet.claims[0]).toMatchObject({
        claimIndex: 0,
        namedSubject: "Melissa",
        boundSubjectNames: ["Klein", "Klein Moretti", "Zhou Mingrui"],
      });
      expect(result.output.observations[0]).toMatchObject({
        readerText:
          "Melissa's ambition is to become a steam mechanic.",
        confidence: unresolvedClaimConfidenceCeiling,
        epistemicStatus: "observed",
      });
      expect(result.output.observations[1]).toBe(
        output.observations[1],
      );
      expect(result.output.observations).toHaveLength(2);
      expect(result.audits).toEqual([
        {
          candidateId: "obs:ambition",
          claimKind: "observation",
          reasonCode: claimGroundingSubjectMismatchReasonCode,
        },
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("publishes untouched when the model keeps the binding", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          message: {
            role: "assistant",
            content: JSON.stringify({
              verdicts: [{ claimIndex: 0, aboutBoundSubject: true }],
            }),
          },
          done_reason: "stop",
        }),
      })),
    );
    try {
      const result = await applyClaimGroundingGate({
        config: baseConfig,
        chapter: 3,
        output,
        priorNamesByRef,
      });
      expect(result.output).toBe(output);
      expect(result.audits).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("restores the pre-subject-check gate byte-for-byte under the 0 arm", async () => {
    const flagOffConfig = {
      ...baseConfig,
      CLAIM_GROUNDING_SUBJECT_CHECK: "0",
    } as IngestionConfig;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const result = await applyClaimGroundingGate({
        config: flagOffConfig,
        chapter: 3,
        output,
        priorNamesByRef,
      });
      // No forward-coverage suspicion exists and the subject router is off:
      // no model call, identical output object, no audits.
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result.output).toBe(output);
      expect(result.audits).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
