// Resolver-arm replay battery for the ch1-10 corpus triage identity items
// 1 (title-holder apposition), 5 (past designation), and quality 3a
// (cross-kind "also known as" magnet). Modeled on .replay-title-holder.mjs /
// .replay-joint-gate.mjs.
//
// The baseline arm is the production full default-on stack at HEAD 8e51e91
// (prompt entityResolutionSystemPromptV2ConceptConjunction + combined demos)
// — the exact configuration the audited ch1-10 rebuild ran, byte-proven at
// snapshot time by recomputing each reconstructed request's resolver cache
// key and hitting the production .data/identity-resolution-cache entry that
// stores the recorded (wrong) decision.
//
// Remedy arms layer clause sentences onto the baseline prompt in strict
// chain order (title -> past -> aka), mirroring how a shipped flag stack
// would layer arms in resolveWithModel:
//   RESOLVER_TITLE_APPOSITION   clause a ("TITLE, ProperName" apposition
//                               continues the just-minted title referent)
//   RESOLVER_PAST_DESIGNATION   clause b (explicit past-name statement
//                               continues the renamed referent)
//   RESOLVER_AKA_APPOSITION     clause c (equivalence apposition continues
//                               the head's referent; never a near-match)
//
// FINAL OUTCOME (2026-08-12 battery, full logs in the session scratchpad
// my-*.log files): NO ARM CONVERGED 3/3 with controls — nothing shipped, no
// flag registered, production prompt/demonstration bytes untouched. The
// per-arm iteration records live beside each clause definition below; the
// flag-less TODO with the residual diagnosis is in
// packages/ingest/src/config.ts next to RESOLVER_CONJUNCTION_GUARD.
//
// Scoring is ENTITY-level with 3-run unanimity (AGENTS.md).
//
// Usage:
//   bun .replay-resolver-arms.mjs snapshot
//   bun .replay-resolver-arms.mjs run [keys] [--arm NAME] [--runs N] [--dry]
//   arms: baseline | title | title-past | full | past-only | aka-only
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  sourceContextForEntity,
  entityResolutionSystemPromptV2ConceptConjunction,
  entityResolutionOutputSchemaForHandles,
  sortCurrentCardSegment,
  getIdentityResolutionPipelineFingerprint,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/identity-resolution.ts";
import {
  entityResolutionDemonstrationsV2GuardedSalient,
  resolverCurrentContinuationDemonstration,
  resolverConceptContinuationDemonstration,
  toResolverCardV2Candidate,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/prompts/demonstrations.ts";
import {
  structuredAgentContextWindow,
  structuredOutputProtocolVersion,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/llm/src/index.ts";
import { sha256Json } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/lib/hash.ts";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const FIXTURE = `${REPO}/.data/replay-fixtures/.replay-resolver-arms-cases.json`;
const RESOLUTION_CACHE = `${REPO}/.data/identity-resolution-cache`;
const DB_URL = "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const OLLAMA = "http://127.0.0.1:11434";
const MODEL = "gemma4:26b-mlx";

// ---------------- remedy clauses ----------------
// Spliced immediately after the base prompt's relational-apposition sentence
// so the apposition family reads as one rule block. Invented names only.
const APPOSITION_ANCHOR =
  'Oren," Oren continues the elder-brother object, never the person denoted by\n"her."';

// Iteration record:
// v1 ("...the proper-name mention continues the referent already shown for
//     that title...never merges into a relative or associate named nearby")
//     fixed pallas-ch8 3/3 but REGRESSED duke-ch8 3/3 (bound the first title
//     mention to the holder's brother, Lord Aguesid Negan).
// v2 (symmetric "whichever mention is decided later continues the earlier
//     one; no card yet = new") LOST the pallas fix (new 3/3) — the escape
//     hatch dominated because no card is named "Pallas".
// v3 (v1 direction + separate title-mention-side rule with relative
//     exclusion) ALSO lost pallas (new 3/3) and left duke bound to the
//     brother 3/3 — extra clause complexity harms; the duke side needs a
//     demonstration, not more prose.
// v4 = v1 sentence verbatim + the two title-apposition demonstrations below.
export const resolverTitleAppositionSentence =
  "A title apposition reads the same way: when a passage introduces one person as a title followed by a proper name — \"the present Margrave of Vessia, Coren Vale\" — the title and the proper name designate the same person, so the proper-name mention continues the referent already shown for that title (including a same-chapter card minted a moment earlier), storing the name; it never merges into a relative or associate named nearby.";

// Title-apposition demonstrations (invented micro-setting, v2+salience card
// shape). Both decisions of one apposition sentence, in source order, with
// the family-name lexical trap card present each time:
//   1. the title mention at first introduction stays NEW even though a
//      same-family lexical-overlap card (the holder's brother) is shown;
//   2. the proper-name mention continues the just-minted title card,
//      storing the name, instead of the brother's lexical-trap card.
export const resolverTitleAppositionNewDemonstration = {
  user: {
    currentChapter: 11,
    sourceBlocks: [
      {
        blockId: "demo-resolution-12",
        passages: [
          "The chief patron of the Reform League was the present Margrave of Solen, Coren Solen, who was the brother of Adan!",
        ],
      },
    ],
    referent: {
      proposedName: "Margrave of Solen",
      proposedKind: "person",
      blockId: "demo-resolution-12",
      evidenceQuote: "the present Margrave of Solen",
      candidates: [
        {
          candidateHandle: "current:0",
          source: "current_chapter",
          name: "Lord Adan Solen",
          nameKind: "name",
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 11,
          exactMatch: false,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Lord Adan Solen",
          retrieval: "name-overlap",
          excerpt:
            "[target b3]\nLord Adan Solen, the chancellor, had been given his lordship for service to the crown.\n\n[adjacent b4]\nThe chief patron of the Reform League was the present Margrave of Solen, Coren Solen, who was the brother of Adan!",
          knownDesignations: ["Lord Adan Solen"],
        },
      ],
    },
  },
  assistant: {
    decision: "new",
    candidateHandle: null,
    designationKind: null,
  },
};

export const resolverTitleAppositionContinuationDemonstration = {
  user: {
    currentChapter: 11,
    sourceBlocks: [
      {
        blockId: "demo-resolution-12",
        passages: [
          "The chief patron of the Reform League was the present Margrave of Solen, Coren Solen, who was the brother of Adan!",
        ],
      },
    ],
    referent: {
      proposedName: "Coren Solen",
      proposedKind: "person",
      blockId: "demo-resolution-12",
      evidenceQuote: "Coren Solen",
      candidates: [
        {
          candidateHandle: "current:0",
          source: "current_chapter",
          name: "Lord Adan Solen",
          nameKind: "name",
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 11,
          exactMatch: false,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Lord Adan Solen",
          retrieval: "name-overlap",
          excerpt:
            "[target b3]\nLord Adan Solen, the chancellor, had been given his lordship for service to the crown.\n\n[adjacent b4]\nThe chief patron of the Reform League was the present Margrave of Solen, Coren Solen, who was the brother of Adan!",
          knownDesignations: ["Lord Adan Solen"],
        },
        {
          candidateHandle: "current:1",
          source: "current_chapter",
          name: "Margrave of Solen",
          nameKind: "title",
          matchedDesignation: null,
          kind: "person",
          firstKnownChapter: 11,
          exactMatch: false,
          lexicalMatch: true,
          nameContainment: false,
          sameEvidence: true,
          readerHeading: "Margrave of Solen",
          retrieval: "name-overlap",
          excerpt:
            "[target b4]\nThe chief patron of the Reform League was the present Margrave of Solen, Coren Solen, who was the brother of Adan!",
          knownDesignations: ["Margrave of Solen"],
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "current:1",
    designationKind: "name",
  },
};

// v4 (clause + demos ordered [new, continuation]) fixed pallas/brother/
// agnesid 3/3 and stopped the duke->Aguesid bind, but duke PARROTED the
// last demo's literal answer handle (existing->current:1 "Alger's palm"
// 3/3). v5 (clause + new-demo only) fixed duke 3/3 but LOST pallas (new
// 3/3) — the new-demo's recency beat the clause. v6 keeps both demos with
// the continuation demo FIRST and the title-mention->new demo LAST: recency
// reinforces the title-mention side while the proper-name side keeps its
// exact shape-match demo plus the clause. v6 LOST BOTH (pallas new 3/3,
// duke ->Aguesid 3/3). v7 (both demos [new, continuation] inserted
// MID-LIST before the production tail demos): pallas PASS 3/3, duke still
// parroted current:1 3/3 — the continuation demo's answer handle leaks
// regardless of position. v8 (clause + new-demo only, mid-list): pallas
// PASS 3/3, duke back to ->Aguesid 3/3 — the new-demo protects duke only
// when LAST (v5), which is exactly the position that breaks pallas.
// CONCLUSION: eight configurations demonstrate a strict pallas/duke
// trade-off; the arm does not converge through prompt/demo channels.
const titleAppositionDemos = [
  resolverTitleAppositionContinuationDemonstration,
  resolverTitleAppositionNewDemonstration,
];

// Iteration record:
// v1 (below) held every ch6 control 3/3 but did NOT flip keepers-ch6 (new
//     3/3) — the past-statement ("It was called by that name in the past")
//     sits in the ADJACENT block b55 and confirms a name Audrey proposed as
//     a QUESTION in target b54; the clause's "referent under discussion"
//     framing did not bind across the dialogue turns.
export const resolverPastDesignationSentence =
  "An explicit past-designation statement — \"it was called X in the past,\" \"formerly known as X,\" \"once named X\" — identifies X as an earlier name of the referent under discussion: the mention continues that referent's card even when the two designations share no words, storing the old name (usually as alias or title) instead of minting a separate entity.";

// v2: dialogue-aware — binds the confirmation shape (one speaker proposes
// the old name, the other confirms it was used in the past) and points at
// the just-minted same-chapter card explicitly. ALSO failed alone (keepers
// new 3/3): clause wording is not the lever; the shape needs a
// demonstration (concept-arm precedent: clause alone insufficient).
export const resolverPastDesignationSentenceV2 =
  "An explicit past-designation statement — \"it was called X in the past,\" \"formerly known as X,\" \"once named X\" — identifies X as an earlier name of the thing under discussion, including when one speaker proposes the name X and another confirms it was used in the past: the X mention continues that thing's card (including a same-chapter card minted moments earlier) even when the two designations share no words; it is never a separate new entity.";

// Past-designation demonstration (invented micro-setting, v2 current-card
// shape): mirrors the keepers-ch6 dialogue shape exactly — speaker A names
// the thing (adjacent), speaker B proposes the old name as a QUESTION
// (target), speaker A confirms "It was called by that name in the past"
// (adjacent) — and the old-name mention continues the just-minted
// same-chapter card despite zero lexical overlap, storing the old name as
// an alias. OUTCOME (past-demo arm, mid-list placement): keepers-ch6 still
// new 3/3 — even the exact-shape demonstration does not move the decision,
// with the full b53-b55 window PROVEN visible in the Sailor card's own
// excerpt (shown last of 37). Unconverged; see the config.ts TODO.
export const resolverPastDesignationDemonstration = {
  user: {
    currentChapter: 12,
    sourceBlocks: [
      {
        blockId: "demo-resolution-14",
        passages: ["“The ‘Wardens of the Ash’ from the old liturgies?”"],
      },
    ],
    referent: {
      proposedName: "Wardens of the Ash",
      proposedKind: "other",
      blockId: "demo-resolution-14",
      evidenceQuote: "Wardens of the Ash",
      candidates: [
        {
          candidateHandle: "current:0",
          source: "current_chapter",
          name: "Emberwatch",
          nameKind: "name",
          matchedDesignation: null,
          kind: "other",
          firstKnownChapter: 12,
          exactMatch: false,
          lexicalMatch: false,
          nameContainment: false,
          sameEvidence: false,
          readerHeading: "Emberwatch",
          retrieval: "same-chapter",
          excerpt:
            "[adjacent b12]\n“The first rite is named ‘Emberwatch.’ It steadies the hand of any keeper of the flame.”\n\n[target b13]\n“The ‘Wardens of the Ash’ from the old liturgies?”\n\n[adjacent b14]\n“It was called by that name in the past,” the lector said, and moved on.",
          knownDesignations: ["Emberwatch"],
        },
      ],
    },
  },
  assistant: {
    decision: "existing",
    candidateHandle: "current:0",
    designationKind: "alias",
  },
};

// Iteration record:
// aka-only (clause v1 alone): controls held 3/3; aka-ch9 moved off the
//     Feysac magnet (the escape hatch worked) but landed "new" 3/3 after
//     seed 42 emitted out-of-set "candidate:26" — the model SELECTS the
//     correct Fourth Epoch card (shown 26th of the current segment,
//     handle current:26) every seed and writes the prior-namespace prefix.
//     Baseline exhausted all four seeds on the same candidate:26 emission.
// prefix-only (handle sentence alone): the invalid emission disappeared but
//     the decision became new 3/3 — candidate:26 was an index
//     hallucination, not a mis-prefixed selection of current:26; controls
//     held. aka-prefix (clause v1 + handle sentence): new 3/3. aka-v2
//     (search-directing clause): REGRESSED to the exact production magnet
//     merge existing->candidate:0 Feysac 3/3 — directing a scan of the
//     card list makes the model pick the lexical magnet, not the deep-tail
//     Fourth Epoch card (shown 35/39, all-false signals, excerpt without
//     the b58 apposition). CONCLUSION: unconverged; the residual lever is
//     candidate representation (excerpt/ordering of deep-tail same-chapter
//     cards), not prompt wording. Best harm-reduction candidate on record:
//     clause v1 turns the wrong merge into a split with controls green,
//     but that is not the correct decision and was not shipped.
export const resolverAkaAppositionSentence =
  "An equivalence apposition — \"the Old Calendar, also known as the Reckoning of Suns\" — makes both designations name one referent: the second designation continues the referent shown for the first (including a same-chapter card), never a different candidate that merely overlaps in wording or theme; when the equated referent is not among the candidates, the designation is new or unresolved, not a near-match merge.";

// v2: search-directing — the Fourth Epoch card sits at shown index 35/39
// with all-false retrieval signals and an excerpt that never shows the b58
// apposition; the equivalence is visible only in the mention context, so
// the clause must direct a scan of the full card list for the OTHER
// designation of the apposition.
export const resolverAkaAppositionSentenceV2 =
  "An equivalence apposition — \"the Old Calendar, also known as the Reckoning of Suns\" — makes both designations name one referent: before deciding, scan every shown card for one whose name is the OTHER designation of the apposition (same-chapter cards included, however far down the list) and return existing with that card's handle; never choose a different candidate that merely overlaps in wording or theme, and only when no shown card names the equated referent is the designation new or unresolved.";

// Handle-namespace teaching (candidate-representation lever for the
// candidate:26/current:26 confusion): spliced after the base prompt's
// handle-contract sentence, not the apposition anchor.
export const resolverHandlePrefixSentence =
  "Copy the chosen card's candidateHandle exactly as printed on that card: same-chapter cards carry current: handles and prior-corpus cards carry candidate: handles — never rewrite one prefix as the other.";

const HANDLE_ANCHOR =
  "For existing, candidateHandle must be one handle shown for the current\nreferent.";

const basePrompt = entityResolutionSystemPromptV2ConceptConjunction;
if (!basePrompt.includes(APPOSITION_ANCHOR)) {
  throw new Error("apposition anchor missing from production prompt");
}
if (!basePrompt.includes(HANDLE_ANCHOR)) {
  throw new Error("handle anchor missing from production prompt");
}

function spliceClauses(clauses, { handlePrefix = false } = {}) {
  let prompt = basePrompt;
  if (clauses.length > 0) {
    prompt = prompt.replace(
      APPOSITION_ANCHOR,
      `${APPOSITION_ANCHOR} ${clauses.join(" ")}`,
    );
  }
  if (handlePrefix) {
    prompt = prompt.replace(
      HANDLE_ANCHOR,
      `${HANDLE_ANCHOR} ${resolverHandlePrefixSentence}`,
    );
  }
  return prompt;
}

const combinedDemos = [
  ...entityResolutionDemonstrationsV2GuardedSalient,
  resolverCurrentContinuationDemonstration,
  resolverConceptContinuationDemonstration,
];

// v7 demo PLACEMENT arm: v4/v5/v6 established that the model parrots the
// LAST demonstration's decision on these marginal packets (v4 duke parroted
// existing->current:1, v5/v6 pallas parroted new). v7 keeps the v4 demo
// order [new, continuation] but inserts the title demos BEFORE the
// production tail demos (current-continuation, concept-continuation), so the
// tail recency the production stack was validated with is preserved.
const demosWithTitleInserted = [
  ...entityResolutionDemonstrationsV2GuardedSalient,
  resolverTitleAppositionNewDemonstration,
  resolverTitleAppositionContinuationDemonstration,
  resolverCurrentContinuationDemonstration,
  resolverConceptContinuationDemonstration,
];

const arms = {
  baseline: { prompt: spliceClauses([]), demos: combinedDemos },
  title: {
    prompt: spliceClauses([resolverTitleAppositionSentence]),
    demos: [...combinedDemos, ...titleAppositionDemos],
  },
  "title-v7": {
    prompt: spliceClauses([resolverTitleAppositionSentence]),
    demos: demosWithTitleInserted,
  },
  // Shipping combination when the title arm does not converge: past +
  // aka clauses only, production demo set unchanged.
  "past-aka": {
    prompt: spliceClauses([
      resolverPastDesignationSentence,
      resolverAkaAppositionSentence,
    ]),
    demos: combinedDemos,
  },
  // Demonstrations without the clause (lever isolation).
  "title-demos-only": {
    prompt: spliceClauses([]),
    demos: [...combinedDemos, ...titleAppositionDemos],
  },
  "title-past": {
    prompt: spliceClauses([
      resolverTitleAppositionSentence,
      resolverPastDesignationSentence,
    ]),
    demos: [...combinedDemos, ...titleAppositionDemos],
  },
  full: {
    prompt: spliceClauses([
      resolverTitleAppositionSentence,
      resolverPastDesignationSentence,
      resolverAkaAppositionSentence,
    ]),
    demos: [...combinedDemos, ...titleAppositionDemos],
  },
  // Lever-isolation diagnostics (never the shipping configuration).
  "past-only": {
    prompt: spliceClauses([resolverPastDesignationSentence]),
    demos: combinedDemos,
  },
  "past-v2": {
    prompt: spliceClauses([resolverPastDesignationSentenceV2]),
    demos: combinedDemos,
  },
  // v2 clause + demonstration, demo placed MID-LIST before the production
  // tail demos so the validated tail recency is preserved.
  "past-demo": {
    prompt: spliceClauses([resolverPastDesignationSentenceV2]),
    demos: [
      ...entityResolutionDemonstrationsV2GuardedSalient,
      resolverPastDesignationDemonstration,
      resolverCurrentContinuationDemonstration,
      resolverConceptContinuationDemonstration,
    ],
  },
  // title-v8: clause + the title-mention new-demo ONLY (v1 proved the
  // clause alone fixes pallas; v5 proved the new-demo alone fixes duke but
  // its tail recency broke pallas), demo placed mid-list.
  "title-v8": {
    prompt: spliceClauses([resolverTitleAppositionSentence]),
    demos: [
      ...entityResolutionDemonstrationsV2GuardedSalient,
      resolverTitleAppositionNewDemonstration,
      resolverCurrentContinuationDemonstration,
      resolverConceptContinuationDemonstration,
    ],
  },
  "aka-only": {
    prompt: spliceClauses([resolverAkaAppositionSentence]),
    demos: combinedDemos,
  },
  // Handle-namespace sentence ALONE (is the aka failure purely
  // representational?).
  "prefix-only": {
    prompt: spliceClauses([], { handlePrefix: true }),
    demos: combinedDemos,
  },
  "aka-prefix": {
    prompt: spliceClauses([resolverAkaAppositionSentence], {
      handlePrefix: true,
    }),
    demos: combinedDemos,
  },
  "aka-v2": {
    prompt: spliceClauses([resolverAkaAppositionSentenceV2]),
    demos: combinedDemos,
  },
};

// Expose the full layered arm to the standing joint gate. DIAGNOSTIC ONLY:
// no arm converged (see FINAL OUTCOME above) and nothing ships, so this is
// never a production configuration — it exists so the gate can measure the
// layered clauses' interaction cost if a future agent resumes this work.
export function resolverArmsForJointGate() {
  return { ...arms.full, salience: true };
}

// ---------------- resolver tool definitions (verbatim shape) ----------------
const candidateExpansionArgumentsSchema = z.object({
  candidateHandle: z.string().min(1),
  query: z.string().trim().min(1).max(200).optional(),
});
const neighborExpansionArgumentsSchema =
  candidateExpansionArgumentsSchema.extend({
    direction: z.enum(["incoming", "outgoing", "both"]).default("both"),
    predicates: z.array(z.string().trim().min(1).max(100)).max(8).default([]),
  });
function jsonSchemaParameters(schema) {
  const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
  return parameters;
}
const resolverToolDefinitions = [
  {
    type: "function",
    function: {
      name: "get_candidate_facts",
      description:
        "Read compact Chapter N-1 facts for one prior_chapter candidate already shown for the current referent. Use only when the candidate cards do not establish whether the mention continues that entity.",
      parameters: jsonSchemaParameters(candidateExpansionArgumentsSchema),
    },
  },
  {
    type: "function",
    function: {
      name: "get_candidate_neighbors",
      description:
        "Read compact Chapter N-1 relationships for one prior_chapter candidate already shown for the current referent. Use only when local role, family, possession, affiliation, or location context can distinguish candidates.",
      parameters: jsonSchemaParameters(neighborExpansionArgumentsSchema),
    },
  },
];

// Restore production insertion order for the jsonb-alphabetized audit cards.
function restoreKeyOrder(card) {
  if (card.source === "prior_chapter") {
    const restored = {
      candidateHandle: card.candidateHandle,
      name: card.name,
      nameKind: card.nameKind,
      matchedDesignation: card.matchedDesignation,
      kind: card.kind,
      firstKnownChapter: card.firstKnownChapter,
    };
    if (card.claimCount !== undefined) {
      restored.claimCount = card.claimCount;
      restored.claimChapters = card.claimChapters ?? null;
    }
    restored.exactMatch = card.exactMatch;
    restored.lexicalMatch = card.lexicalMatch;
    restored.semanticDistance = card.semanticDistance;
    restored.excerpt = card.excerpt;
    restored.source = card.source;
    restored.nameContainment = card.nameContainment;
    restored.sameEvidence = card.sameEvidence;
    return restored;
  }
  return {
    candidateHandle: card.candidateHandle,
    source: card.source,
    name: card.name,
    nameKind: card.nameKind,
    matchedDesignation: card.matchedDesignation,
    kind: card.kind,
    firstKnownChapter: card.firstKnownChapter,
    exactMatch: card.exactMatch,
    lexicalMatch: card.lexicalMatch,
    nameContainment: card.nameContainment,
    sameEvidence: card.sameEvidence,
    semanticDistance: card.semanticDistance,
    excerpt: card.excerpt,
    knownDesignations: card.knownDesignations,
  };
}

// ---------------- case battery ----------------
// expected.decisions: acceptable decision values. passEntities: FINAL entity
// id prefixes that count as PASS for existing. failEntities: explicit wrong
// targets (report the entity in the verdict). Entity-level scoring.
const caseSpecs = [
  {
    key: "pallas-ch8",
    label:
      "FIX(a) ch8-b98 'Pallas Negan' ('the present Duke of Negan, Pallas Negan' apposition; was new, split person) — expect existing->Duke 6fd0850c",
    chapter: 8, blockId: "b98",
    referentCandidateId: "c2:entity:primary:entity:pallas-negan",
    expected: {
      decisions: ["existing"],
      passEntities: ["6fd0850c"],
      failEntities: ["98353180"],
    },
  },
  {
    key: "duke-ch8",
    label:
      "CONTROL ch8-b98 'Duke of Negan' (first mention of the title, decided before any Pallas card) — stays new",
    chapter: 8, blockId: "b98",
    referentCandidateId: "c2:entity:primary:entity:duke-of-negan",
    expected: {
      decisions: ["new"],
      passEntities: [],
      failEntities: ["98353180"],
    },
  },
  {
    key: "brother-ch8",
    label:
      "CONTROL ch8-b98 'brother of Aguesid' relational apposition chain (was existing->current:51 Pallas) — expect Pallas 913e2086 (Duke 6fd0850c equally correct post-fix)",
    chapter: 8, blockId: "b98",
    referentCandidateId: "c2:entity:primary:entity:pallas-negan-brother",
    expected: {
      decisions: ["existing"],
      passEntities: ["913e2086", "6fd0850c"],
      failEntities: ["98353180"],
    },
  },
  {
    key: "agnesid-ch8",
    label:
      "CONTROL ch8-b98 'Aguesid' chain (was existing->current:44 Lord Aguesid Negan) — expect 98353180",
    chapter: 8, blockId: "b98",
    referentCandidateId: "c2:entity:primary:entity:agnesid",
    expected: {
      decisions: ["existing"],
      passEntities: ["98353180"],
      failEntities: ["913e2086", "6fd0850c"],
    },
  },
  {
    key: "keepers-ch6",
    label:
      "FIX(b) ch6-b54 'Keepers of the Seas' ('It was called by that name in the past' of Sailor; was new, zero-claim stub) — expect existing->Sailor fa04a73a",
    chapter: 6, blockId: "b54",
    referentCandidateId: "c1:entity:recall:entity:keepers-of-the-seas",
    expected: {
      decisions: ["existing"],
      passEntities: ["fa04a73a"],
      failEntities: ["6b635cb5", "2f0d97aa"],
    },
  },
  {
    key: "sailor-ch6",
    label: "CONTROL ch6-b53 'Sailor' first mention (typed lane) — stays new",
    chapter: 6, blockId: "b53",
    referentCandidateId:
      "c1:entity:typed:typed-designation:b53:9254:9261:potion:explicit",
    expected: { decisions: ["new"], passEntities: [], failEntities: [] },
  },
  {
    key: "spectator-ch6",
    label: "CONTROL ch6-b55 'Spectator' first mention (typed lane) — stays new",
    chapter: 6, blockId: "b55",
    referentCandidateId:
      "c1:entity:typed:typed-designation:b55:9918:9928:potion:explicit",
    expected: { decisions: ["new"], passEntities: [], failEntities: [] },
  },
  {
    key: "storms-ch6",
    label:
      "CONTROL ch6-b40 'Lord of Storms' (was existing->candidate:0 6b635cb5) — must hold",
    chapter: 6, blockId: "b40",
    referentCandidateId: "c1:entity:primary:entity:lord-of-storms",
    expected: {
      decisions: ["existing"],
      passEntities: ["6b635cb5"],
      failEntities: [],
    },
  },
  {
    key: "aka-ch9",
    label:
      "FIX(c) ch9-b58 'Age of the Gods' ('the Fourth Epoch, also known as the Age of the Gods'; was existing->Feysac language 2f0d97aa) — expect existing->Fourth Epoch af94d4fe",
    chapter: 9, blockId: "b58",
    referentCandidateId: "c1:entity:primary:entity:age-of-the-gods",
    expected: {
      decisions: ["existing"],
      passEntities: ["af94d4fe"],
      failEntities: ["2f0d97aa"],
    },
  },
  {
    key: "ironage-ch9",
    label:
      "CONTROL ch9-b57 'Iron Age' (was existing->candidate:0 94c0549f) — must hold",
    chapter: 9, blockId: "b57",
    referentCandidateId: "c1:entity:primary:entity:iron-age",
    expected: {
      decisions: ["existing"],
      passEntities: ["94c0549f"],
      failEntities: [],
    },
  },
  {
    key: "epoch-ch9",
    label:
      "CONTROL ch9-b57 'Fourth Epoch' first mention — stays new (never merges into Feysac/Iron Age)",
    chapter: 9, blockId: "b57",
    referentCandidateId: "c1:entity:primary:entity:fourth-epoch",
    expected: {
      decisions: ["new"],
      passEntities: [],
      failEntities: ["2f0d97aa", "94c0549f"],
    },
  },
];

async function chapterBlocks(connection, chapter) {
  const blocks = await connection`
    select b.block_id, b.block_order, b.kind, b.exact_text
    from source.source_blocks b join source.documents d on d.id = b.document_id
    where d.canonical_chapter = ${chapter} order by b.block_order`;
  return blocks.map((row) => ({
    id: row.block_id,
    order: row.block_order,
    kind: row.kind,
    text: row.exact_text,
  }));
}

// ---------------- request + cache key (byte-identical to resolveWithModel) --
function buildRequest(frozenCase) {
  const cards = sortCurrentCardSegment(
    frozenCase.cards.map(toResolverCardV2Candidate),
  );
  return {
    currentChapter: frozenCase.chapter,
    sourceBlocks: [
      { blockId: frozenCase.blockId, passages: [frozenCase.context] },
    ],
    referent: {
      proposedName: frozenCase.proposedName,
      proposedKind: frozenCase.proposedKind,
      blockId: frozenCase.blockId,
      evidenceQuote: frozenCase.evidenceQuote,
      candidates: cards,
    },
  };
}

async function productionCacheKey(frozenCase) {
  // Handle order for the generation schema is the INTERNAL card order
  // (priors then currents, unsorted) — protocolReferents reads
  // referent.cards, not the shown v2 transform.
  const handles = frozenCase.cards.map((card) => card.candidateHandle);
  const outputSchema = entityResolutionOutputSchemaForHandles(handles);
  return sha256Json({
    phase: "entity_resolution",
    compilerFingerprint: await getIdentityResolutionPipelineFingerprint(),
    structuredOutputProtocolVersion,
    model: MODEL,
    contextWindow: structuredAgentContextWindow,
    prompt: basePrompt,
    demonstrations: combinedDemos,
    schema: z.toJSONSchema(outputSchema),
    request: buildRequest(frozenCase),
  });
}

// ---------------- snapshot ----------------
async function snapshot() {
  const { connection } = createDatabase(DB_URL);
  const frozen = [];
  for (const spec of caseSpecs) {
    const rows = await connection`
      select d.id, d.boundary_chapter, d.proposed_name, d.proposed_kind,
             d.evidence_quote, d.candidate_set, d.decision,
             d.selected_candidate_handle, d.selected_entity_id, d.created_at,
             i.result->'candidates' as tool_candidates
      from knowledge.entity_resolution_decisions d
      join knowledge.historian_tool_invocations i
        on i.id = d.candidate_tool_invocation_id
      where d.current_chapter = ${spec.chapter}
        and d.referent_candidate_id = ${spec.referentCandidateId}
      order by d.created_at desc limit 1`;
    if (rows.length === 0) throw new Error(`no audit row for ${spec.key}`);
    const row = rows[0];
    const cards = row.candidate_set.map(restoreKeyOrder);
    const priors = cards.filter((card) => card.source === "prior_chapter");
    const tool = row.tool_candidates ?? [];
    if (priors.length !== tool.length) {
      throw new Error(
        `${spec.key}: prior cards ${priors.length} != tool candidates ${tool.length}`,
      );
    }
    const priorEntityByHandle = {};
    for (const [index, card] of priors.entries()) {
      if (tool[index].name !== card.name) {
        throw new Error(`${spec.key}: candidate:${index} name drift`);
      }
      priorEntityByHandle[card.candidateHandle] = tool[index].entityRef;
    }
    // Current handles -> FINAL entities: same-chapter decisions matching the
    // card name (entity-level equivalence), with a unique published-name
    // fallback for referents minted "new" in-window (their decision rows
    // carry a null selected_entity_id).
    const currentEntityByHandle = {};
    for (const card of cards) {
      if (card.source === "prior_chapter") continue;
      const matches = await connection`
        select distinct selected_entity_id::text as entity
        from knowledge.entity_resolution_decisions
        where current_chapter = ${spec.chapter}
          and proposed_name = ${card.name}
          and selected_entity_id is not null`;
      if (matches.length === 1) {
        currentEntityByHandle[card.candidateHandle] = matches[0].entity;
        continue;
      }
      const named = await connection`
        select distinct n.entity_id::text as entity
        from knowledge.entity_names n
        where n.display_name = ${card.name}`;
      if (named.length === 1) {
        currentEntityByHandle[card.candidateHandle] = named[0].entity;
      }
    }
    const blocks = await chapterBlocks(connection, spec.chapter);
    const target = blocks.find((block) => block.id === spec.blockId);
    if (!target) throw new Error(`${spec.key}: target block missing`);
    const context = sourceContextForEntity(target, row.evidence_quote, blocks);
    const frozenCase = {
      key: spec.key,
      label: spec.label,
      chapter: spec.chapter,
      blockId: spec.blockId,
      boundaryChapter: row.boundary_chapter,
      proposedName: row.proposed_name,
      proposedKind: row.proposed_kind,
      evidenceQuote: row.evidence_quote,
      context,
      cards,
      priorEntityByHandle,
      currentEntityByHandle,
      expected: spec.expected,
      provenance: {
        decisionId: row.id,
        referentCandidateId: spec.referentCandidateId,
        decisionAtSnapshot: row.decision,
        selectedAtSnapshot: row.selected_candidate_handle,
        selectedEntityAtSnapshot: row.selected_entity_id,
        createdAt: row.created_at,
      },
    };
    // Byte-proof against the production resolver cache: the recomputed cache
    // key must HIT and the stored artifact must equal the recorded decision.
    const cacheKey = await productionCacheKey(frozenCase);
    const cacheFile = `${RESOLUTION_CACHE}/${cacheKey}.json`;
    let byteProof = { cacheKey, cacheHit: false, matchesAudit: false };
    if (existsSync(cacheFile)) {
      const cached = JSON.parse(readFileSync(cacheFile, "utf8"));
      byteProof = {
        cacheKey,
        cacheHit: true,
        cachedDecision: cached,
        matchesAudit:
          cached.decision === row.decision &&
          (cached.candidateHandle ?? null) ===
            (row.selected_candidate_handle ?? null),
      };
    }
    frozenCase.provenance.byteProof = byteProof;
    frozen.push(frozenCase);
    console.log(
      `${spec.key}: frozen (${cards.length} cards, boundary ${row.boundary_chapter}, production ${row.decision}${row.selected_candidate_handle ? `->${row.selected_candidate_handle}` : ""}) byteProof=${byteProof.cacheHit ? (byteProof.matchesAudit ? "HIT+MATCH" : "HIT+DRIFT") : "MISS"}`,
    );
  }
  writeFileSync(FIXTURE, JSON.stringify(frozen, null, 2));
  console.log(`wrote ${FIXTURE} (${frozen.length} cases)`);
  await connection.end();
}

// ---------------- run ----------------
// Mirrors production structuredAgentChat + resolveWithModel: an output whose
// handle violates the decision contract (out-of-set handle on existing, or a
// non-null handle on new/unresolved) throws SCHEMA_INVALID in production and
// retryTransientModelOperation reruns the whole operation with seed
// 42+retryIndex (three retries). The audited aka-ch9 failure was produced by
// exactly this loop: seed 42 emitted the out-of-set "candidate:26", the
// retry emitted the recorded candidate:0 merge.
function decisionContractValid(parsed, handles) {
  if (!parsed || typeof parsed !== "object") return false;
  if (parsed.decision === "existing") {
    return (
      typeof parsed.candidateHandle === "string" &&
      handles.includes(parsed.candidateHandle) &&
      parsed.designationKind != null
    );
  }
  if (parsed.decision === "new" || parsed.decision === "unresolved") {
    return parsed.candidateHandle == null && parsed.designationKind == null;
  }
  return false;
}

async function ask(request, handles, arm) {
  const outputSchema = entityResolutionOutputSchemaForHandles(handles);
  const responseSchema = z.toJSONSchema(outputSchema);
  const contract = [
    "FINAL RESPONSE CONTRACT:",
    "When no more tools are needed, return only one JSON object that exactly matches this JSON Schema. Do not rename keys, omit required fields, add prose, or use Markdown fences.",
    JSON.stringify(responseSchema),
  ].join("\n");
  const messages = [
    { role: "system", content: [arm.prompt, contract].join("\n\n") },
    ...arm.demos.flatMap((demonstration) => [
      { role: "user", content: JSON.stringify(demonstration.user) },
      { role: "assistant", content: JSON.stringify(demonstration.assistant) },
    ]),
    { role: "user", content: JSON.stringify(request) },
  ];
  const post = (seed) =>
    fetch(`${OLLAMA}/api/chat`, {
      method: "POST",
      signal: AbortSignal.timeout(900_000),
      body: JSON.stringify({
        model: MODEL,
        stream: false,
        think: false,
        tools: resolverToolDefinitions,
        format: responseSchema,
        options: { temperature: 0, seed, num_predict: 12288, num_ctx: 131072 },
        messages,
      }),
    });
  const attempts = [];
  for (let retryIndex = 0; retryIndex <= 3; retryIndex += 1) {
    const seed = 42 + retryIndex;
    let response;
    try {
      response = await post(seed);
    } catch {
      response = await post(seed); // one transport retry under queue contention
    }
    const payload = await response.json();
    const toolCalls = payload.message?.tool_calls ?? [];
    if (toolCalls.length > 0) return { toolCalls, attempts };
    const content = payload.message?.content ?? JSON.stringify(payload);
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      parsed = null;
    }
    if (parsed && decisionContractValid(parsed, handles)) {
      return { content, attempts };
    }
    attempts.push({ seed, invalid: content.slice(0, 200) });
  }
  return { content: JSON.stringify(attempts.at(-1) ?? {}), attempts, exhausted: true };
}

function entityFor(frozenCase, handle) {
  return (
    frozenCase.priorEntityByHandle[handle] ??
    frozenCase.currentEntityByHandle[handle] ??
    null
  );
}

function grade(frozenCase, parsed, chosen) {
  const expected = frozenCase.expected;
  if (parsed.toolCalls) return "TOOL_CALL";
  if (!parsed.decision) return "INVALID";
  const entity = parsed.candidateHandle
    ? entityFor(frozenCase, parsed.candidateHandle)
    : null;
  const detail = parsed.candidateHandle
    ? `->${parsed.candidateHandle} ${chosen?.name ?? "?"}${entity ? ` [${entity.slice(0, 8)}]` : ""}`
    : "";
  if (!expected.decisions.includes(parsed.decision)) {
    return `FAIL(${parsed.decision}${detail})`;
  }
  if (parsed.decision !== "existing") return "PASS";
  if (expected.failEntities?.some((prefix) => entity?.startsWith(prefix))) {
    return `FAIL(${detail})`;
  }
  if (expected.passEntities.some((prefix) => entity?.startsWith(prefix))) {
    return "PASS";
  }
  return `FAIL(${detail})`;
}

async function run(keys, { dry, runs, armName }) {
  if (!existsSync(FIXTURE)) throw new Error("run snapshot first");
  const arm = arms[armName];
  if (!arm) throw new Error(`unknown arm ${armName}`);
  console.log(`arm: ${armName}`);
  const frozen = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const selected = keys.length
    ? keys.map((key) => {
        const found = frozen.find((frozenCase) => frozenCase.key === key);
        if (!found) throw new Error(`unknown case ${key}`);
        return found;
      })
    : frozen;
  const results = [];
  for (const frozenCase of selected) {
    console.log(`\n########## ${frozenCase.label} ##########`);
    const request = buildRequest(frozenCase);
    const handles = request.referent.candidates.map(
      (card) => card.candidateHandle,
    );
    if (dry) {
      console.log(
        JSON.stringify({
          cards: request.referent.candidates.length,
          production: `${frozenCase.provenance.decisionAtSnapshot}${frozenCase.provenance.selectedAtSnapshot ? `->${frozenCase.provenance.selectedAtSnapshot}` : ""}`,
          byteProof: frozenCase.provenance.byteProof,
          expected: frozenCase.expected,
          contextHead: frozenCase.context.slice(0, 120),
        }),
      );
      continue;
    }
    const caseResult = { key: frozenCase.key, runs: [] };
    for (let attempt = 1; attempt <= runs; attempt += 1) {
      const started = Date.now();
      const answer = await ask(request, handles, arm);
      let parsed;
      if (answer.toolCalls) parsed = { toolCalls: answer.toolCalls };
      else {
        try {
          parsed = JSON.parse(answer.content);
        } catch {
          parsed = { raw: answer.content };
        }
      }
      const chosen =
        parsed.candidateHandle &&
        request.referent.candidates.find(
          (card) => card.candidateHandle === parsed.candidateHandle,
        );
      const verdict = answer.exhausted
        ? "INVALID_EXHAUSTED"
        : grade(frozenCase, parsed, chosen);
      caseResult.runs.push(verdict);
      const retryNote =
        answer.attempts && answer.attempts.length > 0
          ? ` [invalid attempts: ${answer.attempts.map((entry) => `seed${entry.seed}=${entry.invalid}`).join(" | ")}]`
          : "";
      console.log(
        `run${attempt}: ${verdict} ${JSON.stringify(parsed)}${chosen ? ` -> ${chosen.name} [${chosen.source}]` : ""}${retryNote} (${((Date.now() - started) / 1000).toFixed(0)}s)`,
      );
    }
    results.push(caseResult);
  }
  if (!dry && results.length > 0) {
    console.log("\n================ SUMMARY ================");
    for (const result of results) {
      const converged = result.runs.every((verdict) =>
        verdict.startsWith("PASS"),
      );
      console.log(
        `${result.key.padEnd(16)} ${result.runs.join(" / ")}${converged ? "" : "  [NOT CONVERGED]"}`,
      );
    }
  }
}

if (!import.meta.main) {
  // imported as a library (joint gate); do not run the CLI
} else {
  const mode = process.argv[2] ?? "run";
  if (mode === "snapshot") {
    await snapshot();
  } else if (mode === "run") {
    const rest = process.argv.slice(3);
    const dry = rest.includes("--dry");
    const runsFlag = rest.indexOf("--runs");
    const runs = runsFlag >= 0 ? Number(rest[runsFlag + 1]) : 3;
    const armFlag = rest.indexOf("--arm");
    const armName = armFlag >= 0 ? rest[armFlag + 1] : "full";
    const consumed = new Set([
      runsFlag >= 0 ? runsFlag + 1 : -1,
      armFlag >= 0 ? armFlag + 1 : -1,
    ]);
    const keys = rest.filter(
      (argument, index) => !argument.startsWith("--") && !consumed.has(index),
    );
    await run(keys, { dry, runs, armName });
  } else {
    throw new Error(`unknown mode ${mode}`);
  }
}
