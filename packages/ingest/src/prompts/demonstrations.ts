/**
 * Spoiler-neutral demonstrations use one invented micro-setting. They teach
 * output behavior and failure boundaries without encoding corpus knowledge.
 */
export const extractionDemonstrationGuide = `
Follow the demonstrations as transformation rules, not story context.

- Reuse one entity for aliases or shorter mentions when continuity is explicit.
- A named kinship, membership, employment, residence, ownership, education, or
  role statement belongs in relationships even if it could also be prose.
- A quote must be one exact contiguous target-block substring.
- Do not create an entity for an incidental body part, action, or generic room
  fragment.
- Do not turn co-occurrence into a relationship. "A cabinet in Orvale" does not
  mean the cabinet owns, contains, or governs Orvale.
- Reader claims state knowledge directly. Never write "the text establishes,"
  "the passage calls," or other extraction commentary. A supported shorter
  designation is phrased naturally, such as "Archive is another name for the
  Lantern Archive."
- Empty arrays are the correct successful answer when nothing qualifies.
`.trim();

const claimRecallDemonstration = {
  user: {
    task: "Independently recover missing durable atomic claims.",
    currentChapterRegistry: [
      {
        ref: "known:field-manual",
        preferredName: "Field Manual of Lantern Orientation",
        kind: "document",
      },
      {
        ref: "known:orientation-ritual",
        preferredName: "Orientation Ritual",
        kind: "event",
      },
      { ref: "known:mara", preferredName: "Mara", kind: "person" },
    ],
    contextOnlyBlocks: [],
    targetBlocks: [
      {
        blockId: "demo-4",
        kind: "paragraph",
        text: "Mara bought a thread-bound Field Manual of Lantern Orientation at the old market. Its vertical script made it difficult to read. The orientation ritual was described near the beginning of the Field Manual.",
      },
    ],
    existingClaims: [
      {
        claimType: "observation",
        candidateId: "observation:manual-exists",
        blockId: "demo-4",
        readerText:
          "The Field Manual of Lantern Orientation is a book.",
        evidenceQuote: "Field Manual of Lantern Orientation",
        entityRef: "known:field-manual",
      },
    ],
  },
  assistant: {
    observations: [
      {
        candidateId: "observation:manual-thread-bound",
        entityRef: "known:field-manual",
        readerText:
          "The Field Manual of Lantern Orientation is thread-bound.",
        importance: "context",
        epistemicStatus: "confirmed",
        blockId: "demo-4",
        evidenceQuote:
          "Mara bought a thread-bound Field Manual of Lantern Orientation at the old market.",
      },
      {
        candidateId: "observation:manual-vertical-script",
        entityRef: "known:field-manual",
        readerText:
          "The Field Manual of Lantern Orientation uses vertical script.",
        importance: "context",
        epistemicStatus: "confirmed",
        blockId: "demo-4",
        evidenceQuote: "Its vertical script made it difficult to read.",
      },
    ],
    relationships: [
      {
        candidateId: "relationship:mara-bought-manual",
        subjectRef: "known:mara",
        predicate: "bought",
        durability: "durable",
        objectRef: "known:field-manual",
        readerText:
          "Mara bought the Field Manual of Lantern Orientation at the old market.",
        importance: "notable",
        epistemicStatus: "confirmed",
        blockId: "demo-4",
        evidenceQuote:
          "Mara bought a thread-bound Field Manual of Lantern Orientation at the old market.",
      },
      {
        candidateId: "relationship:ritual-in-manual",
        subjectRef: "known:orientation-ritual",
        predicate: "is_described_in",
        durability: "durable",
        objectRef: "known:field-manual",
        readerText:
          "The Orientation Ritual is described near the beginning of the Field Manual of Lantern Orientation.",
        importance: "notable",
        epistemicStatus: "confirmed",
        blockId: "demo-4",
        evidenceQuote:
          "The orientation ritual was described near the beginning of the Field Manual.",
      },
    ],
    details: [],
  },
} as const;

export const extractionPhaseDemonstrations = {
  entities_aliases: {
    user: {
      task: "Extract independent source-local designation candidates.",
      currentChapterRegistry: [],
      contextOnlyBlocks: [],
      priorReferences: [],
      targetBlocks: [
        {
          blockId: "demo-1",
          kind: "paragraph",
          text: "Mara's mother had been a village physician. Mara's father, Elias, opened the black notebook on Mara's desk.",
        },
      ],
    },
    assistant: {
      entities: [
        {
          candidateId: "entity:mara-mother",
          ref: "new:mara-mother",
          preferredName: "Mara's mother",
          kind: "person",
          nameKind: "provisional",
          blockId: "demo-1",
          evidenceQuote: "Mara's mother",
        },
        {
          candidateId: "entity:mara-father",
          ref: "new:mara-father",
          preferredName: "Mara's father",
          kind: "person",
          nameKind: "provisional",
          blockId: "demo-1",
          evidenceQuote: "Mara's father",
        },
        {
          candidateId: "entity:elias",
          ref: "new:elias",
          preferredName: "Elias",
          kind: "person",
          nameKind: "name",
          blockId: "demo-1",
          evidenceQuote: "Elias",
        },
        {
          candidateId: "entity:mara-notebook",
          ref: "new:mara-notebook",
          preferredName: "Notebook on Mara's desk",
          kind: "document",
          nameKind: "provisional",
          blockId: "demo-1",
          evidenceQuote: "black notebook on Mara's desk",
        },
      ],
      aliases: [],
    },
  },
  entities_recall: {
    user: {
      task: "Resolve bounded source-local referent recall gaps.",
      currentChapterRegistry: [],
      contextOnlyBlocks: [],
      priorReferences: [],
      targetBlocks: [
        {
          blockId: "demo-referent-recall",
          kind: "paragraph",
          text: "Later, Mara carried the Field Manual into the archive.",
        },
      ],
      referentGaps: [
        {
          gapId: "referent-gap:later",
          blockId: "demo-referent-recall",
          exactText: "Later",
        },
        {
          gapId: "referent-gap:mara",
          blockId: "demo-referent-recall",
          exactText: "Mara",
        },
        {
          gapId: "referent-gap:field-manual",
          blockId: "demo-referent-recall",
          exactText: "Field Manual",
        },
      ],
    },
    assistant: {
      gapResolutions: [
        {
          gapId: "referent-gap:later",
          disposition: "no_durable_referent",
          rationale: "Later is sentence framing, not a story referent.",
        },
        {
          gapId: "referent-gap:mara",
          disposition: "referent_proposed",
          rationale: "Mara is a durable named person.",
        },
        {
          gapId: "referent-gap:field-manual",
          disposition: "referent_proposed",
          rationale: "The Field Manual is a distinct named document.",
        },
      ],
      entities: [
        {
          candidateId: "entity:mara",
          ref: "new:mara",
          preferredName: "Mara",
          kind: "person",
          nameKind: "name",
          blockId: "demo-referent-recall",
          evidenceQuote: "Mara",
        },
        {
          candidateId: "entity:field-manual",
          ref: "new:field-manual",
          preferredName: "Field Manual",
          kind: "document",
          nameKind: "name",
          blockId: "demo-referent-recall",
          evidenceQuote: "Field Manual",
        },
      ],
      aliases: [],
    },
  },
  observations: {
    user: {
      task: "Extract atomic observations.",
      currentChapterRegistry: [
        {
          ref: "known:field-manual",
          preferredName: "Field Manual of Lantern Orientation",
          kind: "document",
        },
      ],
      contextOnlyBlocks: [],
      targetBlocks: [
        {
          blockId: "demo-2",
          kind: "paragraph",
          text: "Mara examined a thread-bound Field Manual of Lantern Orientation. Its vertical script made it difficult to read.",
        },
      ],
    },
    assistant: {
      observations: [
        {
          candidateId: "observation:manual-thread-bound",
          entityRef: "known:field-manual",
          readerText:
            "The Field Manual of Lantern Orientation is thread-bound.",
          importance: "context",
          epistemicStatus: "observed",
          blockId: "demo-2",
          evidenceQuote:
            "a thread-bound Field Manual of Lantern Orientation",
        },
        {
          candidateId: "observation:manual-vertical-script",
          entityRef: "known:field-manual",
          readerText:
            "The Field Manual of Lantern Orientation uses vertical script.",
          importance: "context",
          epistemicStatus: "observed",
          blockId: "demo-2",
          evidenceQuote: "Its vertical script made it difficult to read.",
        },
      ],
    },
  },
  relationships_details: {
    user: {
      task: "Extract atomic relationships and structured details.",
      currentChapterRegistry: [
        { ref: "known:mara", preferredName: "Mara", kind: "person" },
        { ref: "new:oren", preferredName: "Oren", kind: "person" },
        {
          ref: "known:lantern-archive",
          preferredName: "Lantern Archive",
          kind: "place",
        },
      ],
      contextOnlyBlocks: [],
      targetBlocks: [
        {
          blockId: "demo-3",
          kind: "paragraph",
          text: "Mara's elder brother, Oren, worked at the Lantern Archive.",
        },
      ],
    },
    assistant: {
      relationships: [
        {
          candidateId: "relationship:oren-brother-mara",
          subjectRef: "new:oren",
          predicate: "is_brother_of",
          durability: "durable",
          objectRef: "known:mara",
          readerText: "Oren is Mara's elder brother.",
          importance: "notable",
          epistemicStatus: "confirmed",
          blockId: "demo-3",
          evidenceQuote: "Mara's elder brother, Oren",
        },
        {
          candidateId: "relationship:oren-workplace",
          subjectRef: "new:oren",
          predicate: "works_at",
          durability: "durable",
          objectRef: "known:lantern-archive",
          readerText: "Oren works at the Lantern Archive.",
          importance: "notable",
          epistemicStatus: "confirmed",
          blockId: "demo-3",
          evidenceQuote:
            "Mara's elder brother, Oren, worked at the Lantern Archive.",
        },
      ],
      details: [],
    },
  },
  claim_recall: claimRecallDemonstration,
  targeted_gleaning: {
    user: {
      task: "Recover missing atomic claims for bounded coverage gaps.",
      currentChapterRegistry: [
        {
          ref: "known:field-manual",
          preferredName: "Field Manual of Lantern Orientation",
          kind: "document",
        },
        {
          ref: "known:orientation-ritual",
          preferredName: "Orientation Ritual",
          kind: "event",
        },
        { ref: "known:mara", preferredName: "Mara", kind: "person" },
      ],
      contextOnlyBlocks: [],
      targetBlocks: [
        {
          blockId: "demo-4",
          kind: "paragraph",
          text: "Mara bought a thread-bound Field Manual of Lantern Orientation at the old market. Its vertical script made it difficult to read. The orientation ritual was described near the beginning of the Field Manual.",
        },
      ],
      coverageGaps: [
        {
          gapId: "gap:demo-4:27:62",
          kind: "known_entity_occurrence",
          required: false,
          blockId: "demo-4",
          startCodePoint: 27,
          endCodePoint: 62,
          exactText: "Field Manual of Lantern Orientation",
          normalizedText: "field manual of lantern orientation",
          candidateRefs: [
            {
              ref: "known:field-manual",
              preferredName: "Field Manual of Lantern Orientation",
            },
          ],
        },
        {
          gapId: "gap:demo-4:192:204",
          kind: "unresolved_partial_designation",
          required: true,
          blockId: "demo-4",
          startCodePoint: 192,
          endCodePoint: 204,
          exactText: "Field Manual",
          normalizedText: "field manual",
          candidateRefs: [
            {
              ref: "known:field-manual",
              preferredName: "Field Manual of Lantern Orientation",
            },
          ],
        },
      ],
      existingClaims: [
        {
          claimType: "observation",
          candidateId: "observation:manual-owner",
          blockId: "demo-4",
          readerText:
            "Mara owns the Field Manual of Lantern Orientation.",
          evidenceQuote:
            "a thread-bound Field Manual of Lantern Orientation at the old market",
          entityRef: "known:field-manual",
        },
        {
          claimType: "observation",
          candidateId: "observation:ritual-source",
          blockId: "demo-4",
          readerText:
            "The Orientation Ritual is described in the Field Manual.",
          evidenceQuote:
            "The orientation ritual was described near the beginning of the Field Manual.",
          entityRef: "known:orientation-ritual",
        },
      ],
    },
    assistant: {
      gapResolutions: [
        {
          gapId: "gap:demo-4:27:62",
          disposition: "claim_proposed",
          rationale:
            "The sentence states who bought the manual and where.",
        },
        {
          gapId: "gap:demo-4:192:204",
          disposition: "claim_proposed",
          rationale:
            "The sentence relates the ritual to the named manual.",
        },
      ],
      observations: [
        {
          candidateId: "observation:manual-thread-bound",
          entityRef: "known:field-manual",
          readerText:
            "The Field Manual of Lantern Orientation is thread-bound.",
          importance: "context",
          epistemicStatus: "confirmed",
          blockId: "demo-4",
          evidenceQuote:
            "Mara bought a thread-bound Field Manual of Lantern Orientation at the old market.",
        },
        {
          candidateId: "observation:manual-vertical-script",
          entityRef: "known:field-manual",
          readerText:
            "The Field Manual of Lantern Orientation uses vertical script.",
          importance: "context",
          epistemicStatus: "confirmed",
          blockId: "demo-4",
          evidenceQuote: "Its vertical script made it difficult to read.",
        },
      ],
      relationships: [
        {
          candidateId: "relationship:mara-bought-manual",
          subjectRef: "known:mara",
          predicate: "bought",
        durability: "durable",
          objectRef: "known:field-manual",
          readerText:
            "Mara bought the Field Manual of Lantern Orientation at the old market.",
          importance: "notable",
          epistemicStatus: "confirmed",
          blockId: "demo-4",
          evidenceQuote:
            "Mara bought a thread-bound Field Manual of Lantern Orientation at the old market.",
        },
        {
          candidateId: "relationship:ritual-in-manual",
          subjectRef: "known:orientation-ritual",
          predicate: "is_described_in",
        durability: "durable",
          objectRef: "known:field-manual",
          readerText:
            "The Orientation Ritual is described near the beginning of the Field Manual of Lantern Orientation.",
          importance: "notable",
          epistemicStatus: "confirmed",
          blockId: "demo-4",
          evidenceQuote:
            "The orientation ritual was described near the beginning of the Field Manual.",
        },
      ],
      details: [],
    },
  },
} as const;

export const editorialDemonstrationGuide = `
Spoiler-neutral editorial examples:

Claims:
0. Oren is Mara's elder brother.
1. Oren works as an archivist at the Lantern Archive.
2. Oren's hands shook while he locked a cabinet.

Bad cumulative lead:
"Oren's hands shook while he locked a cabinet."
Why bad: it opens on one episode and omits the stable identity and role.

Good cumulative lead:
"Oren is Mara's elder brother and an archivist at the Lantern Archive."
Why good: it orients the reader, consolidates supported stable facts, and
leaves the isolated action to chronology.

Good content plan for those indexed claims:
{"stableClaimIndexes":[0,1],"episodicClaimIndexes":[2]}
Why good: selection and ordering are decided before prose realization; the
transient third claim remains available in chronology without displacing
orientation.

Attributed prose unit 0:
- Oren is Mara's elder brother.
- Oren works as an archivist at the Lantern Archive.
Good realization:
{"realizations":[[0,"Oren is Mara's elder brother and works as an archivist at the Lantern Archive."]]}
Why good: the sentence synthesizes every fact assigned to its compiler-owned
unit, and the model does not choose or invent evidence references.

Evidence quote:
"Mara's elder brother, Oren"
Bad chapter update:
"Mara's elder brother, Oren."
Good chapter update:
"Oren is Mara's elder brother."
Why good: it is a complete reader-facing proposition that preserves the fact
and certainty. Never add commentary about what the reader learns merely to
make the update differ lexically from its evidence.

Do not copy these names or facts into another answer. Apply only the editorial
pattern to the supplied subject and claims.
`.trim();

export const presentationDemonstrationGuide = `
Spoiler-neutral title examples:

- Source name "brass key" plus a supported claim that Mara carries it:
  "Brass key carried by Mara" (contextual).
- Later attested source name "Archive master key":
  "Archive master key" (attested), which may replace the earlier contextual
  title from that later boundary onward.
- Source name "Oren":
  "Oren" (attested), not "Oren with shaking hands."

Never add a qualifier that is only visually adjacent, transient, inferred, or
unsupported.
`.trim();

export const identityDemonstrationGuide = `
Spoiler-neutral identity examples:

- "The Kingdom of Orvale was renamed the Republic of Orvale" supports one
  evolving polity, with the newly adopted attested designation preferred from
  that chapter onward.
- "Oren carried a revolver" does not prove that a separately indexed brass
  revolver is the same object.
- "Oren picked up the same brass revolver he had left on the desk" can support
  continuity when both candidate profiles and the current exact quote agree.

Similarity proposes candidates; current exact evidence decides. Related is not
identical, and uncertainty must remain uncertainty.
`.trim();

/**
 * Actual schema-shaped turns for source-local mention resolution. These use
 * only the invented demonstration setting and teach both positive continuity
 * and tempting non-identity cases.
 */
const entityResolutionDemonstrationBatch = [
  {
    user: {
      currentChapter: 8,
      sourceBlocks: [
        {
          blockId: "demo-resolution-1",
          passages: [
            "A brass lantern stood on Mara's desk. Later that evening, Mara lifted the dented brass lantern from the desk.",
          ],
        },
        {
          blockId: "demo-resolution-2",
          passages: [
            "A wooden chair stood beside the wooden desk.",
          ],
        },
        {
          blockId: "demo-resolution-3",
          passages: [
            "A second clerk named Mara joined the archive. She was not Mara the physician.",
          ],
        },
        {
          blockId: "demo-resolution-4",
          passages: [
            "The masked archivist entered, but nobody could tell which archivist wore the mask.",
          ],
        },
        {
          blockId: "demo-resolution-5",
          passages: [
            "Mara's elder brother, Oren, returned from the archive.",
          ],
        },
      ],
      referents: [
        {
          referentId: "demo:dented-lantern",
          proposedName: "Dented brass lantern",
          proposedKind: "item",
          blockId: "demo-resolution-1",
          evidenceQuote: "the dented brass lantern",
          candidates: [
            {
              candidateHandle: "current:0",
              source: "current_chapter",
              name: "Brass lantern",
              nameKind: "provisional",
              matchedDesignation: null,
              kind: "item",
              firstKnownChapter: 8,
              exactMatch: false,
              lexicalMatch: true,
              nameContainment: true,
              sameEvidence: false,
              semanticDistance: null,
              excerpt: "A brass lantern stood on Mara's desk.",
            },
          ],
        },
        {
          referentId: "demo:wooden-chair",
          proposedName: "Wooden chair",
          proposedKind: "item",
          blockId: "demo-resolution-2",
          evidenceQuote: "A wooden chair",
          candidates: [
            {
              candidateHandle: "current:0",
              source: "current_chapter",
              name: "Wooden desk",
              nameKind: "provisional",
              matchedDesignation: null,
              kind: "item",
              firstKnownChapter: 8,
              exactMatch: false,
              lexicalMatch: true,
              nameContainment: false,
              sameEvidence: false,
              semanticDistance: null,
              excerpt: "A wooden desk stood near the window.",
            },
          ],
        },
        {
          referentId: "demo:second-mara",
          proposedName: "Mara",
          proposedKind: "person",
          blockId: "demo-resolution-3",
          evidenceQuote: "A second clerk named Mara",
          candidates: [
            {
              candidateHandle: "candidate:0",
              source: "prior_chapter",
              name: "Mara",
              nameKind: "name",
              matchedDesignation: "Mara",
              kind: "person",
              firstKnownChapter: 2,
              exactMatch: true,
              lexicalMatch: true,
              nameContainment: false,
              sameEvidence: false,
              semanticDistance: 0,
              excerpt: "Mara is the village physician.",
            },
          ],
        },
        {
          referentId: "demo:masked-archivist",
          proposedName: "Masked archivist",
          proposedKind: "person",
          blockId: "demo-resolution-4",
          evidenceQuote: "The masked archivist",
          candidates: [
            {
              candidateHandle: "candidate:0",
              source: "prior_chapter",
              name: "Archivist Oren",
              nameKind: "title",
              matchedDesignation: "Archivist Oren",
              kind: "person",
              firstKnownChapter: 3,
              exactMatch: false,
              lexicalMatch: true,
              nameContainment: false,
              sameEvidence: false,
              semanticDistance: 0.2,
              excerpt: "Oren works as an archivist.",
            },
            {
              candidateHandle: "candidate:1",
              source: "prior_chapter",
              name: "Archivist Vale",
              nameKind: "title",
              matchedDesignation: "Archivist Vale",
              kind: "person",
              firstKnownChapter: 4,
              exactMatch: false,
              lexicalMatch: true,
              nameContainment: false,
              sameEvidence: false,
              semanticDistance: 0.21,
              excerpt: "Vale works as an archivist.",
            },
          ],
        },
        {
          referentId: "demo:oren",
          proposedName: "Oren",
          proposedKind: "person",
          blockId: "demo-resolution-5",
          evidenceQuote: "Mara's elder brother, Oren",
          candidates: [
            {
              candidateHandle: "candidate:0",
              source: "prior_chapter",
              name: "Mara's elder brother",
              nameKind: "provisional",
              matchedDesignation: null,
              kind: "person",
              firstKnownChapter: 3,
              exactMatch: false,
              lexicalMatch: false,
              nameContainment: false,
              sameEvidence: false,
              semanticDistance: 0.12,
              excerpt: "Mara has an elder brother.",
            },
          ],
        },
      ],
    },
    assistant: {
      decisions: [
        {
          referentId: "demo:dented-lantern",
          decision: "existing",
          candidateHandle: "current:0",
          designationKind: "provisional",
        },
        {
          referentId: "demo:wooden-chair",
          decision: "new",
          candidateHandle: null,
          designationKind: null,
        },
        {
          referentId: "demo:second-mara",
          decision: "new",
          candidateHandle: null,
          designationKind: null,
        },
        {
          referentId: "demo:masked-archivist",
          decision: "unresolved",
          candidateHandle: null,
          designationKind: null,
        },
        {
          referentId: "demo:oren",
          decision: "existing",
          candidateHandle: "candidate:0",
          designationKind: "name",
        },
      ],
    },
  },
] as const;

/**
 * Production resolves one referent per agent invocation. Keep each teaching
 * turn at that same semantic and schema boundary; a five-decision example in
 * front of a one-decision response schema encouraged cross-referent leakage.
 */
// Replay-validated persona-adoption demonstration variant for the
// relationships_details phase (EXTRACT_PERSONA_IDENTITY_CONTRACT): extends the
// baseline demo with the one shape it never taught — an in-scene adoption
// ("Call me Lantern Warden") emitting same_identity_as with confirmed status.
export const relationshipsDetailsPersonaDemonstration = {
  user: {
    ...extractionPhaseDemonstrations.relationships_details.user,
    currentChapterRegistry: [
      ...extractionPhaseDemonstrations.relationships_details.user
        .currentChapterRegistry,
      {
        ref: "new:lantern-warden",
        preferredName: "Lantern Warden",
        kind: "unknown",
      },
    ],
    targetBlocks: [
      ...extractionPhaseDemonstrations.relationships_details.user
        .targetBlocks,
      {
        blockId: "demo-3b",
        kind: "paragraph",
        text: "Within the circle Mara put on the brass mask. 'Call me Lantern Warden,' she said, and the circle addressed her so thereafter.",
      },
    ],
  },
  assistant: {
    relationships: [
      ...extractionPhaseDemonstrations.relationships_details.assistant
        .relationships,
      {
        candidateId: "relationship:mara-lantern-warden-identity",
        subjectRef: "known:mara",
        predicate: "same_identity_as",
        durability: "durable",
        objectRef: "new:lantern-warden",
        readerText: "Mara has adopted the persona Lantern Warden.",
        importance: "notable",
        epistemicStatus: "confirmed",
        blockId: "demo-3b",
        evidenceQuote: "'Call me Lantern Warden,' she said",
      },
    ],
    details: [],
  },
};

export const entityResolutionDemonstrations =
  entityResolutionDemonstrationBatch[0]!.user.referents.map(
    (referent, index) => {
      const decision =
        entityResolutionDemonstrationBatch[0]!.assistant.decisions[index]!;
      return {
        user: {
          currentChapter:
            entityResolutionDemonstrationBatch[0]!.user.currentChapter,
          sourceBlocks:
            entityResolutionDemonstrationBatch[0]!.user.sourceBlocks.filter(
              (block) => block.blockId === referent.blockId,
            ),
          referent: {
            proposedName: referent.proposedName,
            proposedKind: referent.proposedKind,
            blockId: referent.blockId,
            evidenceQuote: referent.evidenceQuote,
            candidates: referent.candidates,
          },
        },
        assistant: {
          decision: decision.decision,
          candidateHandle: decision.candidateHandle,
          designationKind: decision.designationKind,
        },
      };
    },
  );

// Card v2: the mechanical v1 -> v2 candidate transform, kept as one source of
// truth so demonstrations can never drift from the live card shape. An
// exact-match prior card leads with the stored designation that matched
// (readerHeading keeps the entity's current heading as context), and the raw
// semantic-distance float is replaced with a categorical retrieval label so a
// context-bled distance can never outshine an exact name arithmetically.
export function toResolverCardV2Candidate<
  T extends {
    source: string;
    name: string;
    matchedDesignation: string | null;
    exactMatch: boolean;
    lexicalMatch: boolean;
    semanticDistance: number | null;
  },
>(candidate: T) {
  const { semanticDistance: _distance, ...rest } = candidate;
  return {
    ...rest,
    name:
      candidate.exactMatch && candidate.matchedDesignation
        ? candidate.matchedDesignation
        : candidate.name,
    readerHeading: candidate.name,
    retrieval:
      candidate.source === "prior_chapter"
        ? candidate.exactMatch
          ? ("exact-name" as const)
          : candidate.lexicalMatch
            ? ("name-overlap" as const)
            : ("context-similarity" as const)
        : candidate.exactMatch
          ? ("exact-name" as const)
          : candidate.lexicalMatch
            ? ("name-overlap" as const)
            : ("same-chapter" as const),
  };
}

// The one shape v1 never taught: an exact-match prior candidate whose reader
// heading diverged from the matched designation (the aftermath of an identity
// merge). The audited ch13 failure — mention "Klein", true entity shown under a
// corrupted heading — is exactly this; the local passage continuing the person
// makes it `existing`, not `new`.
const resolverCardV2HeadingDivergenceDemonstration = {
  user: {
    currentChapter: 8,
    sourceBlocks: [
      {
        blockId: "demo-resolution-6",
        passages: [
          "Sela set the ledger down and continued sorting the archive shelves as she had every morning.",
        ],
      },
    ],
    referent: {
      proposedName: "Sela",
      proposedKind: "person",
      blockId: "demo-resolution-6",
      evidenceQuote: "Sela set the ledger down",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Sela",
          nameKind: "name",
          matchedDesignation: "Sela",
          kind: "person",
          firstKnownChapter: 5,
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Oren's assistant",
          retrieval: "exact-name" as const,
          excerpt: "Oren's assistant, Sela, sorts the archive shelves.",
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "candidate:0",
    designationKind: "name",
  },
};

export const entityResolutionDemonstrationsV2 = [
  ...entityResolutionDemonstrations.map((demonstration) => ({
    ...demonstration,
    user: {
      ...demonstration.user,
      referent: {
        ...demonstration.user.referent,
        candidates: demonstration.user.referent.candidates.map(
          toResolverCardV2Candidate,
        ),
      },
    },
  })),
  resolverCardV2HeadingDivergenceDemonstration,
];

// Same-chapter guard demonstration (replay-validated): a mention with an
// exact-name PRIOR candidate must not merge onto a zero-shared-designation
// same-chapter card merely because that card is the chapter-title character
// with the fattest excerpt — the audited ch42 Leonard→Klee shape. The passage
// continues Rell; nothing states Rell IS Tobin.
const resolverSameChapterGuardDemonstration = {
  user: {
    currentChapter: 8,
    sourceBlocks: [
      {
        blockId: "demo-resolution-7",
        passages: [
          "Rell did not answer. He kept sorting the evening post beside the counter, deep in thought.",
        ],
      },
    ],
    referent: {
      proposedName: "Rell",
      proposedKind: "person",
      blockId: "demo-resolution-7",
      evidenceQuote: "Rell did not answer",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Rell",
          nameKind: "name",
          matchedDesignation: "Rell",
          kind: "person",
          firstKnownChapter: 6,
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Rell Danton",
          retrieval: "exact-name" as const,
          excerpt: "Rell Danton delivers the evening post.",
        },
        {
          candidateHandle: "current:0",
          source: "current_chapter",
          name: "Tobin",
          nameKind: "name",
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 8,
          exactMatch: false,
          lexicalMatch: false,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Tobin",
          retrieval: "same-chapter" as const,
          excerpt:
            "[target b0]\nChapter 8: Counter Clerk Tobin\n\n[adjacent b1]\nTobin wiped the counter and greeted the morning visitors.",
          knownDesignations: ["Tobin"],
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "candidate:0",
    designationKind: "name",
  },
};

export const entityResolutionDemonstrationsV2Guarded = [
  ...entityResolutionDemonstrationsV2,
  resolverSameChapterGuardDemonstration,
];

// Exact-name current-chapter continuation demonstration (replay-validated,
// RESOLVER_CURRENT_CONTINUATION_DEMO): the one shape no demo taught — a later
// mention continuing an exact-name current-chapter card on plain narrative
// continuity, with no explicit identity statement. The audited Class B
// duplicate pairs (ch29 Mrs. Rochelle, ch42 Klee) all had this exact card
// shown and still minted a duplicate; the only exact-name demos taught "new"
// (Mara homonym) or prior-card continuation. Appended after the same-chapter
// guard demonstration in the guarded arm.
export const resolverCurrentContinuationDemonstration = {
  user: {
    currentChapter: 8,
    sourceBlocks: [
      {
        blockId: "demo-resolution-8",
        passages: [
          "“I finished the morning ledger,” Bram said, setting down his pen at the archive counter.",
        ],
      },
    ],
    referent: {
      proposedName: "Bram",
      proposedKind: "person",
      blockId: "demo-resolution-8",
      evidenceQuote: "Bram said",
      candidates: [
        {
          candidateHandle: "current:0",
          source: "current_chapter",
          name: "Bram",
          nameKind: "name",
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 8,
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Bram",
          retrieval: "exact-name" as const,
          excerpt:
            "[target b2]\nBram unlocked the archive counter at dawn and set out the day’s ledger.\n\n[adjacent b3]\nThe reading room stayed empty until the first patrons arrived.",
          knownDesignations: ["Bram"],
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "current:0",
    designationKind: "name",
  },
};

// Concept-continuation demonstration (replay-validated,
// RESOLVER_CONCEPT_CONTINUATION): a class-term mention ("could now call
// herself a Lanternkeeper") continues the established concept entity despite
// a kind mismatch; the zero-claim same-name kind-unknown duplicate with an
// empty excerpt is an accidental duplicate, not a distinct referent; a
// concept excerpt naming a DIFFERENT person is normal (claims about members
// are stored near the concept). Also teaches the valid designationKind
// ("name" — baseline runs emitted invalid "term", which production rejects
// and retries). Ships only together with the salience fields and prompt
// sentence: each half alone was proven insufficient or harmful.
export const resolverConceptContinuationDemonstration = {
  user: {
    currentChapter: 9,
    sourceBlocks: [
      {
        blockId: "demo-resolution-8",
        passages: [
          "The orientation ritual concluded at dusk. Mara could now call herself a Lanternkeeper, though the word still felt foreign to her.",
        ],
      },
    ],
    referent: {
      proposedName: "Lanternkeeper",
      proposedKind: "person",
      blockId: "demo-resolution-8",
      evidenceQuote: "a Lanternkeeper",
      candidates: [
        {
          candidateHandle: "candidate:0",
          source: "prior_chapter",
          name: "Lanternkeeper",
          nameKind: "name",
          matchedDesignation: "Lanternkeeper",
          kind: "term",
          firstKnownChapter: 3,
          claimCount: 14,
          claimChapters: "3-8",
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Lanternkeeper",
          retrieval: "exact-name" as const,
          excerpt: "Oren has been a Lanternkeeper for ten years.",
        },
        {
          candidateHandle: "candidate:1",
          source: "prior_chapter",
          name: "Lanternkeeper",
          nameKind: "title",
          matchedDesignation: "Lanternkeeper",
          kind: "unknown",
          firstKnownChapter: 5,
          claimCount: 0,
          claimChapters: null,
          exactMatch: true,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Lanternkeeper",
          retrieval: "exact-name" as const,
          excerpt: "",
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "candidate:0",
    designationKind: "name",
  },
};

// Constant claim-record salience for the prior cards of the existing guarded
// demonstrations. The concept-continuation arm shows claimCount/claimChapters
// on every live prior card, so every demonstration prior card must model the
// fields or the shape teaches that they are optional noise. Invented
// constants, replay-validated with the combined arm; live cards get trusted
// SQL counts.
const demonstrationClaimSalience: Record<
  string,
  readonly [number, string]
> = {
  // second-clerk homonym demo: prior Mara is established
  Mara: [6, "2-7"],
  // masked archivist demo: two candidates, both modestly established
  "Archivist Oren": [4, "3-7"],
  "Archivist Vale": [3, "4-7"],
  // Oren relational continuation
  "Mara's elder brother": [2, "3"],
  // Sela heading-divergence demo
  Sela: [8, "5-7"],
  // Rell same-chapter guard demo
  Rell: [5, "6-7"],
};

// Mechanical key-preserving insertion: claimCount/claimChapters sit directly
// after firstKnownChapter, mirroring where trusted retrieval places them on
// live cards.
function withCardClaimSalience<
  T extends { source: string; name: string },
>(card: T) {
  if (card.source !== "prior_chapter") return card;
  const [claimCount, claimChapters] =
    demonstrationClaimSalience[card.name] ?? [3, "2-7"];
  const salient: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(card)) {
    salient[key] = value;
    if (key === "firstKnownChapter") {
      salient.claimCount = claimCount;
      salient.claimChapters = claimChapters;
    }
  }
  return salient as T & {
    claimCount: number;
    claimChapters: string | null;
  };
}

export const entityResolutionDemonstrationsV2GuardedSalient =
  entityResolutionDemonstrationsV2Guarded.map((demonstration) => ({
    ...demonstration,
    user: {
      ...demonstration.user,
      referent: {
        ...demonstration.user.referent,
        candidates: demonstration.user.referent.candidates.map(
          (card) => withCardClaimSalience(card),
        ),
      },
    },
  }));
