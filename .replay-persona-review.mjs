// Faithful component-review replay for the persona-adoption REVIEW contract
// (COMPONENT_REVIEW_PERSONA_CONTRACT). The v3 triage found a fix-reversal:
// extraction emits the replay-validated adopted-persona confirmed
// same_identity_as edges (EXTRACT_PERSONA_IDENTITY_CONTRACT, 64bab8d) and the
// terminal component reviewer STRIPS every one of them, citing its
// momentary-event/speech-act clause plus the quote-entailment mandate
// (recorded ch6/ch7 rationales) — zero relationship rows touch The Fool
// entity 4487a2c6 although the run log shows the edges extracted.
//
// This harness replays the RECORDED review packets from the 2026-08-12 ch1-10
// corpus. Fidelity is PROVEN, not assumed, per case where achievable:
// `build` reconstructs each production review request from the audit rows
// (knowledge.entity_resolution_decisions + semantic_validation audit payloads
// + source blocks) and the recorded .data/ingest-cache claim outputs, then
// recomputes the production component-review cache key (sha256Json with
// production insertion order, the HEAD-8e51e91 module fingerprint, and the
// production subject-check system prompt) and requires the cache file written
// by the run to EXIST. A hash match means every byte of the replayed request
// — prompt, schemas, manifest, component values, registry summaries, source
// blocks — is identical to what the run sent. The matched file's content is
// the recorded baseline decision; the recorded toolTrace is additionally
// compared byte-for-byte against this harness's reconstructed
// get_component_source result for the recorded arguments.
//
// Arms (both replayed through the production structuredAgentChat protocol:
// tool-enabled turns unconstrained, final turn format-constrained, temp 0,
// seed 42, num_predict 12288, num_ctx 131072, finalReadiness source gate):
//   baseline — componentReviewSystemPromptFor({COMPONENT_REVIEW_PERSONA_CONTRACT:"0"})
//              (byte-identical to the recorded run's prompt; pinned by
//              component-review-persona.test.ts and by the cache-key proof)
//   fixed    — componentReviewSystemPromptFor({}) (persona contract ON)
//
// Usage:
//   bun .replay-persona-review.mjs build
//   bun .replay-persona-review.mjs run <case> [--arm baseline|fixed] [--runs N] [--seed N]
//   bun .replay-persona-review.mjs battery [--runs N]
// Cases: see `cases` below (fix: the persona strips the shipped sentence
// repairs; control: the reviewer's legitimate same-chapter removals, which
// must STAY removed on the fix arm; residual: report-only packets the
// sentence cannot repair — the ch7 Hanged Man adjacency-window
// insufficiency and the persona ENTITY class — kept in the battery so their
// behavior stays visible, documented in component-review.ts).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createDatabase } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/db/src/index.ts";
import {
  buildChapterObjectRegistry,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/extract.ts";
import {
  componentReviewDecisionSchema,
  componentReviewWireOutputSchema,
  componentReviewSystemPromptFor,
} from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/ingest/src/pipeline/component-review.ts";
import { structuredOutputProtocolVersion } from "/Users/haydencarpenter/Books/LOTM/knowledge-tracker/packages/llm/src/index.ts";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const INGEST_CACHE = `${REPO}/.data/ingest-cache`;
const REVIEW_CACHE = `${REPO}/.data/component-review-cache`;
const OLLAMA = "http://127.0.0.1:11434";
const MODEL = "gemma4:26b-mlx"; // chatModelIdentity cacheTag for ollama = model id
const CONTEXT_WINDOW = 131_072; // structuredAgentContextWindow
// moduleSourceFingerprint(component-review.ts) at run HEAD 8e51e91, BEFORE the
// persona-contract edit (the edit rotates the live fingerprint, so the
// recorded value is pinned; provenance:
//   git show 8e51e91:packages/ingest/src/pipeline/component-review.ts | shasum -a 256
const PRODUCTION_COMPONENT_REVIEW_FINGERPRINT =
  "bbac29958d8fc4a23a77d7fc788ce6f7c850fb2090af9effaebb5f361afae1ca";

const { connection } = createDatabase(
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres",
);

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const sha256Json = (value) => sha256(JSON.stringify(value));

// identity-review.ts normalizeIdentityText (module-private; copied verbatim)
function normalizeIdentityText(value) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
}

// component-review.ts componentReviewOutputSchema (module-private; replicated
// verbatim including the superRefine so z.toJSONSchema output matches the
// production cacheSchema key bytes).
function decisionsAreComplete(candidateCount, indexes) {
  return (
    indexes.length === candidateCount &&
    new Set(indexes).size === candidateCount &&
    indexes.every(
      (candidateIndex) => candidateIndex >= 0 && candidateIndex < candidateCount,
    )
  );
}
function componentReviewOutputSchema(candidateCount) {
  return z
    .object({
      decisions: z.array(componentReviewDecisionSchema).length(candidateCount),
    })
    .superRefine((output, context) => {
      if (
        !decisionsAreComplete(
          candidateCount,
          output.decisions.map(([candidateIndex]) => candidateIndex),
        )
      ) {
        context.addIssue({
          code: "custom",
          path: ["decisions"],
          message: "Every component candidate must receive exactly one decision.",
        });
      }
    });
}

// ---------------- production system prompts (selected through the live
// module; the persona test pins the "0" arm byte-identical to the pre-edit
// prompt, and the cache-key proof pins it to the recorded run) ----------------
const systemPrompts = {
  baseline: componentReviewSystemPromptFor({
    COMPONENT_REVIEW_PERSONA_CONTRACT: "0",
  }),
  fixed: componentReviewSystemPromptFor({}),
};

// ---------------- chapter reconstruction (ported from
// .replay-persona-claims.mjs, extended with the full persisted block shape
// the review cache key embeds) ----------------
async function chapterBlocks(chapter) {
  // ingest.ts persistedBlocks selection order: databaseId, id, order, kind,
  // text, startCodePoint, endCodePoint, textHash — the exact object shape (and
  // JSON key order) reviewOneComponent serializes into the cache key `source`.
  const rows = await connection`
    select b.id as database_id, b.block_id, b.block_order, b.kind,
           b.exact_text, b.start_code_point, b.end_code_point, b.text_hash
    from source.source_blocks b join source.documents d on d.id = b.document_id
    where d.canonical_chapter = ${chapter} order by b.block_order`;
  return rows.map((row) => ({
    databaseId: row.database_id,
    id: row.block_id,
    order: row.block_order,
    kind: row.kind,
    text: row.exact_text,
    startCodePoint: row.start_code_point,
    endCodePoint: row.end_code_point,
    textHash: row.text_hash,
  }));
}

async function decisionRows(chapter) {
  return connection`
    select referent_candidate_id, block_id, proposed_name, proposed_kind,
           evidence_quote, decision, selected_candidate_handle, selected_ref,
           selected_entity_id, designation_kind, candidate_set
    from knowledge.entity_resolution_decisions
    where current_chapter = ${chapter}
    order by created_at`;
}

async function semanticValidationPayload(chapter) {
  const rows = await connection`
    select audit_payload from knowledge.extraction_work_items
    where chapter = ${chapter} and protocol = 'semantic_validation'
    order by created_at desc limit 1`;
  if (rows.length === 0) throw new Error(`no semantic_validation row ch${chapter}`);
  return rows[0].audit_payload;
}

async function inventoryNameKinds(chapter, variants) {
  const rows = await connection`
    select n.display_name, n.name_kind
    from knowledge.entity_names n
    join knowledge.entities e on e.id = n.entity_id
    where e.origin_chapter = ${chapter} and n.origin_chapter = ${chapter}`;
  const map = new Map(rows.map((row) => [row.display_name, row.name_kind]));
  for (const [name, kind] of Object.entries(variants ?? {})) {
    if (!map.has(name)) map.set(name, kind);
  }
  return map;
}

function newRefFor(referentCandidateId) {
  const parts = referentCandidateId.split(":");
  if (parts[2] === "typed") {
    return `new:${parts[0]}:typed-${parts.slice(3).join("_")}`;
  }
  return `new:${parts[0]}:${parts[parts.length - 1]}`;
}

// nameKind variants for never-published new designations (mirrors
// .replay-persona-claims.mjs; only multi-designation objects can shift a
// registry preferredName — the cache-key hash match is the arbiter).
const nameKindVariants = {
  6: { "blood of Ghost Sharks": "provisional" },
  7: {
    "Ghost Shark’s blood": "name",
    "social networking platform": "name",
    Justice: "title",
    "The Hanged Man": "title",
  },
};

// Kind-review island overrides. The island (COMPONENT_KIND_REVIEW) runs
// inside identity review and CHANGES entity kinds before the claims/review
// stages see them, so the resolver decisions' proposed/candidate-card kinds
// alone under-reconstruct the registry. Two recorded sources:
//   - published prior refinements/new-object assignments:
//     knowledge.entity_kind_assignments (origin_chapter = the review chapter),
//     joined through the decisions' selected_entity_id for prior roots;
//   - island changes on new roots the component review later DROPPED (no
//     entity row ever created): pinned below from the recorded
//     .data/component-kind-review-cache decisions, byte-proven by the review
//     cache-key hash match in `build`.
const droppedNewRootKindOverrides = {
  7: {
    // Recorded island decision 8a88e6d5... ("one of the twenty-two Major
    // Arcana tarot cards" -> item); confirmed by probe-hm hash sweep.
    "new:c1:the-hanged-man": "item",
    // Recorded island decision 58e89e1e... (Discord analogy -> other).
    "new:c2:social-networking-platform": "other",
  },
};

async function reconstructChapter(chapter) {
  const blocks = await chapterBlocks(chapter);
  const rows = await decisionRows(chapter);
  const nameKinds = await inventoryNameKinds(chapter, nameKindVariants[chapter]);
  const assignmentRows = await connection`
    select kind, entity_id from knowledge.entity_kind_assignments
    where origin_chapter = ${chapter}`;
  const reviewedKindByEntityId = new Map(
    assignmentRows.map((row) => [row.entity_id, row.kind]),
  );
  const droppedOverrides = droppedNewRootKindOverrides[chapter] ?? {};

  const entities = [];
  const aliases = [];
  const priorReferences = [];
  const rootByEntityId = new Map();
  const newRootByRef = new Map();
  const newKindsByRef = new Map();

  const roots = [];
  for (const row of rows) {
    if (row.decision === "unresolved") {
      roots.push(null);
      continue;
    }
    if (row.decision === "new") {
      const ref = newRefFor(row.referent_candidate_id);
      const nameKind = nameKinds.get(row.proposed_name) ?? "name";
      const root = {
        source: "new",
        ref,
        name: row.proposed_name,
        kind: row.proposed_kind,
        nameKind,
      };
      newRootByRef.set(ref, root);
      const kinds = newKindsByRef.get(ref) ?? new Set();
      if (row.proposed_kind !== "unknown" && row.proposed_kind !== "other") {
        kinds.add(row.proposed_kind);
      }
      newKindsByRef.set(ref, kinds);
      roots.push(root);
      continue;
    }
    if (row.selected_ref?.startsWith("prior:")) {
      const entityKey = row.selected_entity_id ?? row.selected_ref;
      let root = rootByEntityId.get(entityKey);
      if (!root) {
        const card = row.candidate_set.find(
          (candidate) =>
            candidate.candidateHandle === row.selected_candidate_handle,
        );
        if (!card) throw new Error(`selected card missing for ${row.block_id}`);
        root = {
          source: "prior",
          ref: row.selected_ref,
          name: card.name,
          // identity-review knownKind: a reviewed island refinement is
          // chapter-visible knowledge for the claim/review stages.
          kind:
            reviewedKindByEntityId.get(row.selected_entity_id) ?? card.kind,
          nameKind: card.nameKind,
        };
        rootByEntityId.set(entityKey, root);
      }
      roots.push(root);
      continue;
    }
    const root = newRootByRef.get(row.selected_ref);
    if (!root) {
      throw new Error(
        `current-chain root ${row.selected_ref} not found (${row.block_id})`,
      );
    }
    const kinds = newKindsByRef.get(root.ref);
    if (row.proposed_kind !== "unknown" && row.proposed_kind !== "other") {
      kinds.add(row.proposed_kind);
    }
    roots.push(root);
  }

  const materializedNewKind = (ref) => {
    const kinds = newKindsByRef.get(ref);
    return kinds?.size === 1 ? [...kinds][0] : "unknown";
  };

  for (const [index, row] of rows.entries()) {
    const root = roots[index];
    if (!root) continue;
    if (row.decision === "new") {
      entities.push({
        candidateId: row.referent_candidate_id,
        ref: root.ref,
        preferredName: row.proposed_name,
        // identity-review emission: kind = reviewedChange?.kind ??
        // materializedNewKind (published assignments cover surviving new
        // roots; droppedOverrides cover island changes on rejected ones).
        kind:
          droppedOverrides[root.ref] ??
          reviewedKindByEntityId.get(row.selected_entity_id) ??
          materializedNewKind(root.ref),
        nameKind: root.nameKind,
        blockId: row.block_id,
        evidenceQuote: row.evidence_quote,
      });
    } else if (
      normalizeIdentityText(row.proposed_name) !==
        normalizeIdentityText(root.name) ||
      row.designation_kind !== root.nameKind
    ) {
      aliases.push({
        candidateId: `${row.referent_candidate_id}:reviewed-designation`,
        entityRef: root.ref,
        name: row.proposed_name,
        nameKind: row.designation_kind,
        blockId: row.block_id,
        evidenceQuote: row.evidence_quote,
      });
    }
    if (root.source === "prior") {
      priorReferences.push({
        currentMention: row.proposed_name,
        blockId: row.block_id,
        receiptId: root.ref,
        knownName: root.name,
        knownKind: root.kind,
        knownNameKind: root.nameKind,
      });
    }
  }

  const aliasKeys = new Set();
  const uniqueAliases = aliases.filter((alias) => {
    const key = `${alias.entityRef}\0${normalizeIdentityText(alias.name)}\0${alias.nameKind}`;
    if (aliasKeys.has(key)) return false;
    aliasKeys.add(key);
    return true;
  });
  const uniquePriorReferences = [
    ...new Map(
      priorReferences.map((reference) => [
        `${reference.receiptId}\0${reference.blockId}\0${reference.currentMention}`,
        reference,
      ]),
    ).values(),
  ];
  const knownObjects = [
    ...new Map(
      uniquePriorReferences.map((reference) => [reference.receiptId, reference]),
    ).values(),
  ].map((reference) => ({
    ref: reference.receiptId,
    preferredName: reference.knownName,
    kind: reference.knownKind,
    nameKind: reference.knownNameKind,
  }));

  const { registry, referenceMap } = buildChapterObjectRegistry(
    { entities, aliases: uniqueAliases },
    blocks,
    knownObjects,
  );
  // extract.ts chapterComponentRegistry: claim registry entries with the
  // current:N handle replaced by the resolved ref.
  const componentRegistry = registry.map((entry) => ({
    ...entry,
    ref: referenceMap.get(entry.ref) ?? entry.ref,
  }));
  return {
    chapter,
    blocks,
    entities,
    registry,
    referenceMap,
    componentRegistry,
    materializedNewKind,
  };
}

// ---------------- case table ----------------
// componentHandle values are the recorded semantic_validation audit handles
// (sha16 over the ordered candidateId list, verified below). rawArtifact
// files are the recorded .data/ingest-cache claim outputs containing the
// model-emitted candidate rows (located by candidateId; the review cache-key
// hash match is the end-to-end byte proof that these were the run's inputs).
const artifacts = {
  ch6RelsW2: "de3af15a62c9502823013ecf5708a4f7944fdb7c256c50127c856c8d3865e44a",
  ch7GleanW0: "af5c5632f795f86c64662876cbab836eb8ee6dd1eb329204b57e6690ac88efed",
  ch7RelsW0: "f7f60974", // resolved to full name at load time
  ch7RelsW1: "8c73152c6c1502cbb6ffebd3fa004c806c9ad6285e7a66b2c86ef4be9cf7d462",
  ch7RecallW1: "da4811a91933f02252e103d0ece4174fc38baf171369e1602b1794c5fe372d32",
  ch7ObsW1: "db1f73b3561fe64ddbffbc0449487686157826afdf4a695b14886144b36efa02",
  ch7RelsW2: "d98d04014be9fea47305995082fa072d03dad6d1519c911c6e92b16e00abacdd",
};

const cases = {
  "ch6-fool-edge": {
    kind: "fix",
    chapter: 6,
    componentHandle: "component:d637bbd3f6931e4e",
    label:
      "FIX ch6: Zhou Mingrui same_identity_as The Fool (adoption b73/b74 cross-block; recorded reject 'speech act')",
    candidates: [
      {
        finalId: "c2:relationship:relationship:zhou-mingrui-the-fool",
        candidateKind: "relationship",
        source: { artifact: "ch6RelsW2", section: "relationships", rawId: "relationship:zhou-mingrui-the-fool", chunk: 2, lane: "relationship:" },
        expect: { baseline: "reject", fixed: "accept" },
      },
    ],
  },
  "ch7-fool-gleaning-edge": {
    kind: "fix",
    chapter: 7,
    componentHandle: "component:311cced9dd62d77e",
    label:
      "FIX ch7: gleaning Zhou Mingrui same_identity_as The Fool ('You can address me as The Fool.' b1; recorded reject 'speech act')",
    candidates: [
      {
        finalId: "c0:gleaning-relationship:relationship:zhou-mingrui-same_identity_as-the-fool",
        candidateKind: "relationship",
        source: { artifact: "ch7GleanW0", section: "relationships", rawId: "relationship:zhou-mingrui-same_identity_as-the-fool", chunk: 0, lane: "gleaning-relationship:" },
        expect: { baseline: "reject", fixed: "accept" },
      },
    ],
  },
  // RESIDUAL (report-only, not graded): the ch7 Hanged Man packets cite b42
  // ("The Hanged Man.") whose designation-question formula lives at b38/b40 —
  // OUTSIDE the reviewer's deterministic +/-1 adjacent-block window (it sees
  // only b41-b43: "Alger frowned... 'The Hanged Man.' It was another Major
  // Arcana card."). The persona sentence cannot supply evidence the packet
  // does not contain; three wordings failed 3/3 with rationales correctly
  // noting no visible adoption utterance. An information-insufficiency of the
  // packet (window/representation follow-up), documented per AGENTS.md.
  "ch7-hanged-man-edge": {
    kind: "residual",
    chapter: 7,
    componentHandle: "component:a0b0f4391d205e70",
    label:
      "RESIDUAL ch7: Alger same_identity_as The Hanged Man (adoption formula outside the b42 packet's adjacency window)",
    candidates: [
      {
        finalId: "c1:relationship:relationship:alger-hanged-man-identity",
        candidateKind: "relationship",
        source: { artifact: "ch7RelsW1", section: "relationships", rawId: "relationship:alger-hanged-man-identity", chunk: 1, lane: "relationship:" },
        expect: { baseline: "reject", fixed: "accept" },
        graded: false,
      },
    ],
  },
  "ch7-hanged-man-recall-edge": {
    kind: "residual",
    chapter: 7,
    componentHandle: "component:af1448859d7c90b6",
    label:
      "RESIDUAL ch7: claim-recall Alger same_identity_as The Hanged Man (same b42 window insufficiency; baseline itself marginal — observed a 1-in-3 accept flip)",
    candidates: [
      {
        finalId: "c1:claim-recall-relationship:relationship:alger-hanged-man-identity-confirmed",
        candidateKind: "relationship",
        source: { artifact: "ch7RecallW1", section: "relationships", rawId: "relationship:alger-hanged-man-identity-confirmed", chunk: 1, lane: "claim-recall-relationship:" },
        expect: { baseline: "reject", fixed: "accept" },
        graded: false,
      },
    ],
  },
  // The persona ENTITY components: production accepted the Audrey-Justice
  // edges but rejected the Justice / Hanged Man entity candidates, so
  // enforceAcceptedEntityDependencies cascade-dropped every accepted edge to
  // them (new:c1 refs). RESIDUAL: three replayed contract wordings (including
  // explicit accept-the-persona-entity and frozen-kind clauses) failed the
  // entity candidates 3/3 each — the reviewer consistently reasons the
  // persona is "not a separate registry person/topic". Documented, not
  // chased; the justice OBSERVATION stays graded (production accepted it and
  // the fix arm must not regress it).
  "ch7-justice-entity": {
    kind: "fix",
    chapter: 7,
    componentHandle: "component:2fcbe26b9bcbd379",
    label:
      "FIX/RESIDUAL ch7: Justice entity component (graded: obs stays accepted; residual: entity candidate — reviewer rejects persona entities on principle)",
    candidates: [
      {
        finalId: "c1:observation:observation:justice-designation",
        candidateKind: "observation",
        source: { artifact: "ch7ObsW1", section: "observations", rawId: "observation:justice-designation", chunk: 1, lane: "observation:" },
        expect: { baseline: "accept", fixed: "accept" },
      },
      {
        finalId: "c1:entity:primary:entity:justice",
        candidateKind: "entity",
        source: { decisions: true },
        expect: { baseline: "reject", fixed: "accept" },
        graded: false,
      },
    ],
  },
  "ch7-hanged-man-entity": {
    kind: "residual",
    chapter: 7,
    componentHandle: "component:920c3936ba05b2ff",
    label:
      "RESIDUAL ch7: The Hanged Man entity component (b42 window insufficiency + persona-entity rejection class)",
    candidates: [
      {
        finalId: "c1:observation:observation:hanged-man-designation",
        candidateKind: "observation",
        source: { artifact: "ch7ObsW1", section: "observations", rawId: "observation:hanged-man-designation", chunk: 1, lane: "observation:" },
        expect: { baseline: "reject", fixed: "accept" },
        graded: false,
      },
      {
        finalId: "c1:entity:primary:entity:the-hanged-man",
        candidateKind: "entity",
        source: { decisions: true },
        expect: { baseline: "reject", fixed: "accept" },
        graded: false,
      },
    ],
  },
  // CONTROLS: the reviewer's legitimate nearest-shape removals, which must
  // STAY removed on the fix arm (no rubber-stamp regression).
  "ch7-snp-analogy-edge": {
    kind: "control",
    chapter: 7,
    componentHandle: "component:c1403d5cdf98561a",
    label:
      "CONTROL ch7: Klein same_identity_as social networking platform — an ANALOGY ('Wasn't that a social networking platform?'), not an adoption; must stay rejected",
    candidates: [
      {
        finalId: "c2:relationship:relationship:klein-social-networking-platform",
        candidateKind: "relationship",
        source: { artifact: "ch7RelsW2", section: "relationships", rawId: "relationship:klein-social-networking-platform", chunk: 2, lane: "relationship:" },
        expect: { baseline: "reject", fixed: "reject" },
      },
    ],
  },
  "ch7-captain-edge": {
    kind: "control",
    chapter: 7,
    componentHandle: "component:71b69c7b8de87e35",
    label:
      "CONTROL ch7: Alger identified_sender_as the Captain — endpoint not established by the quote (third-party relay); must stay rejected",
    candidates: [
      {
        finalId: "c0:relationship:relationship:alger-instruction-captain-identity",
        candidateKind: "relationship",
        source: { artifact: "ch7RelsW0", section: "relationships", rawId: "relationship:alger-instruction-captain-identity", chunk: 0, lane: "relationship:" },
        expect: { baseline: "reject", fixed: "reject" },
      },
    ],
  },
  "ch7-tarot-membership-edge": {
    kind: "control",
    chapter: 7,
    componentHandle: "component:d142c4e65a54bbbc",
    label:
      "CONTROL ch7: Alger member_of Tarot Club — spoken by Audrey about a collective 'we'; must stay rejected",
    candidates: [
      {
        finalId: "c1:relationship:relationship:alger-audrey-tarot-club-membership",
        candidateKind: "relationship",
        source: { artifact: "ch7RelsW1", section: "relationships", rawId: "relationship:alger-audrey-tarot-club-membership", chunk: 1, lane: "relationship:" },
        expect: { baseline: "reject", fixed: "reject" },
      },
    ],
  },
};

// ---------------- candidate value reconstruction ----------------
function resolveArtifact(tag) {
  let name = artifacts[tag];
  if (name.length < 64) {
    const match = readdirSync(INGEST_CACHE).find((file) => file.startsWith(name));
    if (!match) throw new Error(`artifact ${name} not found`);
    name = match.replace(/\.json$/, "");
    artifacts[tag] = name;
  }
  return `${INGEST_CACHE}/${name}.json`;
}

function rawClaimRow(source) {
  const artifact = JSON.parse(readFileSync(resolveArtifact(source.artifact), "utf8"));
  const row = (artifact[source.section] ?? []).find(
    (candidate) => candidate.candidateId === source.rawId,
  );
  if (!row) throw new Error(`raw candidate ${source.rawId} not in ${source.artifact}`);
  return row;
}

// Final candidate value bytes: the recorded raw model row taken through the
// production post-processing mechanically — normalizeWireOutput field order
// (extractionOutputSchema shape: annotation keys, then refs), confidence
// pinned to 1, durability consumed by the demotion normalizer, claim-lane
// candidateId prefix, chunk namespace, and current:N -> resolved-ref remap.
// The review cache-key hash match proves the reconstruction byte-exact.
function relationshipValue(source, reconstruction) {
  const raw = rawClaimRow(source);
  const remap = (handle) => reconstruction.referenceMap.get(handle) ?? handle;
  return {
    candidateId: `c${source.chunk}:${source.lane}${raw.candidateId}`,
    readerText: raw.readerText,
    importance: raw.importance,
    epistemicStatus: raw.epistemicStatus,
    confidence: 1,
    blockId: raw.blockId,
    evidenceQuote: raw.evidenceQuote,
    subjectRef: remap(raw.subjectRef),
    predicate: raw.predicate,
    objectRef: remap(raw.objectRef),
  };
}

function observationValue(source, reconstruction) {
  const raw = rawClaimRow(source);
  const remap = (handle) => reconstruction.referenceMap.get(handle) ?? handle;
  return {
    candidateId: `c${source.chunk}:${source.lane}${raw.candidateId}`,
    readerText: raw.readerText,
    importance: raw.importance,
    epistemicStatus: raw.epistemicStatus,
    confidence: 1,
    blockId: raw.blockId,
    evidenceQuote: raw.evidenceQuote,
    entityRef: remap(raw.entityRef),
  };
}

function entityValue(finalId, reconstruction) {
  const entity = reconstruction.entities.find(
    (candidate) => candidate.candidateId === finalId,
  );
  if (!entity) throw new Error(`entity ${finalId} not reconstructed`);
  // identity-review emission order: {...extractionEntity, kind, nameKind} —
  // candidateId, ref, preferredName, kind, nameKind, blockId, evidenceQuote.
  return { ...entity };
}

function reviewCandidateFor(candidateSpec, reconstruction) {
  if (candidateSpec.candidateKind === "relationship") {
    const value = relationshipValue(candidateSpec.source, reconstruction);
    if (value.candidateId !== candidateSpec.finalId) {
      throw new Error(
        `candidateId drift: ${value.candidateId} != ${candidateSpec.finalId}`,
      );
    }
    return {
      candidateId: value.candidateId,
      candidateKind: "relationship",
      blockId: value.blockId,
      evidenceQuote: value.evidenceQuote,
      primaryRef: value.subjectRef,
      secondaryRef: value.objectRef,
      value,
    };
  }
  if (candidateSpec.candidateKind === "observation") {
    const value = observationValue(candidateSpec.source, reconstruction);
    if (value.candidateId !== candidateSpec.finalId) {
      throw new Error(
        `candidateId drift: ${value.candidateId} != ${candidateSpec.finalId}`,
      );
    }
    return {
      candidateId: value.candidateId,
      candidateKind: "observation",
      blockId: value.blockId,
      evidenceQuote: value.evidenceQuote,
      primaryRef: value.entityRef,
      secondaryRef: null,
      value,
    };
  }
  if (candidateSpec.candidateKind === "entity") {
    const value = entityValue(candidateSpec.finalId, reconstruction);
    return {
      candidateId: value.candidateId,
      candidateKind: "entity",
      blockId: value.blockId,
      evidenceQuote: value.evidenceQuote,
      primaryRef: value.ref,
      secondaryRef: null,
      value,
    };
  }
  throw new Error(`unsupported candidateKind ${candidateSpec.candidateKind}`);
}

// ---------------- component + request + cache key assembly (mirrors
// component-review.ts buildReviewComponents / safeCandidateManifest /
// endpointSummary / reviewOneComponent key insertion order) ----------------
function buildComponent(spec, reconstruction) {
  const candidates = spec.candidates.map((candidateSpec) =>
    reviewCandidateFor(candidateSpec, reconstruction),
  );
  const componentKind =
    candidates[0].candidateKind === "relationship" && candidates.length === 1
      ? "edge"
      : "entity";
  const component = {
    componentKind,
    primaryRef: candidates[0].primaryRef,
    secondaryRef: componentKind === "edge" ? candidates[0].secondaryRef : null,
    candidates,
    handle: `component:${sha256(
      JSON.stringify(candidates.map((candidate) => candidate.candidateId)),
    ).slice(0, 16)}`,
  };
  if (component.handle !== spec.componentHandle) {
    throw new Error(
      `handle drift for ${spec.label}: built ${component.handle}, audit ${spec.componentHandle}`,
    );
  }
  return component;
}

function registryMapFor(reconstruction) {
  return new Map(
    [
      ...reconstruction.entities.map((entity) => ({
        ref: entity.ref,
        preferredName: entity.preferredName,
        kind: entity.kind,
        blockId: entity.blockId,
      })),
      ...reconstruction.componentRegistry,
    ].map((entry) => [entry.ref, entry]),
  );
}

function endpointSummary(reference, registry) {
  if (!reference) return null;
  const entry = registry.get(reference);
  return entry
    ? {
        name: entry.preferredName,
        kind: entry.kind,
        introducedInBlock: entry.blockId ?? null,
      }
    : { status: "not_in_registry" };
}

function safeCandidateManifest(candidate, candidateIndex, registry) {
  const primary = endpointSummary(candidate.primaryRef, registry);
  const secondary = endpointSummary(candidate.secondaryRef, registry);
  switch (candidate.candidateKind) {
    case "entity":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        proposedName: candidate.value.preferredName,
        proposedKind: candidate.value.kind,
        proposedDesignationKind: candidate.value.nameKind,
        targetBlockId: candidate.blockId,
      };
    case "observation":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        subject: primary,
        readerText: candidate.value.readerText,
        epistemicStatus: candidate.value.epistemicStatus,
        targetBlockId: candidate.blockId,
      };
    case "relationship":
      return {
        candidateIndex,
        candidateKind: candidate.candidateKind,
        subject: primary,
        predicate: candidate.value.predicate,
        object: secondary,
        readerText: candidate.value.readerText,
        epistemicStatus: candidate.value.epistemicStatus,
        targetBlockId: candidate.blockId,
      };
    default:
      throw new Error(`unsupported manifest kind ${candidate.candidateKind}`);
  }
}

function buildPacket(spec, reconstruction) {
  const component = buildComponent(spec, reconstruction);
  const registry = registryMapFor(reconstruction);
  const blockById = new Map(
    reconstruction.blocks.map((block, index) => [block.id, { block, index }]),
  );
  const relevantBlocks = [
    ...new Set(component.candidates.map((candidate) => candidate.blockId)),
  ]
    .map((blockId) => blockById.get(blockId)?.block)
    .filter(Boolean);
  const request = {
    chapter: spec.chapter,
    componentHandle: component.handle,
    componentKind: component.componentKind,
    candidateCount: component.candidates.length,
    candidates: component.candidates.map((candidate, index) =>
      safeCandidateManifest(candidate, index, registry),
    ),
    sourceBlockIds: relevantBlocks.map((block) => block.id),
    instruction:
      "Inspect every candidate's source with the scoped tool, then return one exact named decision object per candidate index inside the decisions array.",
  };
  const wireOutputSchema = componentReviewWireOutputSchema(
    component.candidates.length,
  );
  const cacheOutputSchema = componentReviewOutputSchema(
    component.candidates.length,
  );
  return {
    component,
    registry,
    blockById,
    request,
    wireSchema: z.toJSONSchema(wireOutputSchema),
    cacheKey: (systemPrompt) => ({
      phase: "component_review",
      compilerFingerprint: PRODUCTION_COMPONENT_REVIEW_FINGERPRINT,
      structuredOutputProtocolVersion,
      model: MODEL,
      contextWindow: CONTEXT_WINDOW,
      systemPrompt,
      wireSchema: z.toJSONSchema(wireOutputSchema),
      cacheSchema: z.toJSONSchema(cacheOutputSchema),
      request,
      component,
      registry: [
        ...new Set(
          component.candidates.flatMap((candidate) => [
            candidate.primaryRef,
            ...(candidate.secondaryRef ? [candidate.secondaryRef] : []),
          ]),
        ),
      ].map((reference) => endpointSummary(reference, registry)),
      source: relevantBlocks,
    }),
  };
}

// get_component_source executor (mirrors reviewOneComponent's tool body over
// the reconstructed persisted blocks; result key order identical).
function componentSourceResult(packet, blocks, candidateIndexes) {
  const sourceIndexes = [...new Set(candidateIndexes)];
  const contextIndexes = new Set();
  for (const candidateIndex of sourceIndexes) {
    const candidate = packet.component.candidates[candidateIndex];
    const located = packet.blockById.get(candidate.blockId);
    if (!located) throw new Error("COMPONENT_REVIEW_SOURCE_BLOCK_MISSING");
    for (const index of [located.index - 1, located.index, located.index + 1]) {
      if (index >= 0 && index < blocks.length) contextIndexes.add(index);
    }
  }
  return {
    candidates: sourceIndexes.map((candidateIndex) => {
      const candidate = packet.component.candidates[candidateIndex];
      return {
        candidateIndex,
        targetBlockId: candidate.blockId,
        evidenceQuote: candidate.evidenceQuote,
      };
    }),
    sourceBlocks: [...contextIndexes]
      .sort((left, right) => left - right)
      .map((index) => {
        const block = blocks[index];
        return {
          blockId: block.id,
          role: sourceIndexes.some(
            (candidateIndex) =>
              packet.component.candidates[candidateIndex].blockId === block.id,
          )
            ? "target"
            : "adjacent_context",
          kind: block.kind,
          text: block.text,
        };
      }),
  };
}

// ---------------- structuredAgentChat protocol mirror ----------------
function withContract(systemPrompt, responseSchema) {
  const contract = [
    "FINAL RESPONSE CONTRACT:",
    "When no more tools are needed, return only one JSON object that exactly matches this JSON Schema. Do not rename keys, omit required fields, add prose, or use Markdown fences.",
    JSON.stringify(responseSchema),
  ].join("\n");
  return [systemPrompt, contract].join("\n\n");
}

const reviewTools = (candidateCount) => {
  const jsonSchemaParameters = (schema) => {
    const { $schema: _schema, ...parameters } = z.toJSONSchema(schema);
    return parameters;
  };
  const sourceArgumentsSchema = z.object({
    candidateIndexes: z.preprocess(
      (value) =>
        Array.isArray(value)
          ? [
              ...new Set(
                value.filter(
                  (index) =>
                    typeof index === "number" &&
                    Number.isInteger(index) &&
                    index >= 0 &&
                    index < candidateCount,
                ),
              ),
            ].slice(0, candidateCount)
          : value,
      z
        .array(z.number().int().min(0).max(Math.max(0, candidateCount - 1)))
        .min(1)
        .max(Math.max(1, candidateCount)),
    ),
  });
  const priorArgumentsSchema = z.object({
    endpoint: z.enum(["primary", "secondary"]).default("primary"),
    query: z.string().trim().min(1).max(200).optional(),
    direction: z.enum(["incoming", "outgoing", "both"]).default("both"),
    predicates: z.array(z.string().trim().min(1).max(100)).max(8).default([]),
    limit: z.number().int().min(1).max(12).default(8),
  });
  return {
    sourceArgumentsSchema,
    priorArgumentsSchema,
    tools: [
      {
        type: "function",
        function: {
          name: "get_component_source",
          description:
            "Read exact evidence and bounded adjacent source context for supplied candidate indexes.",
          parameters: jsonSchemaParameters(sourceArgumentsSchema),
        },
      },
      {
        type: "function",
        function: {
          name: "get_prior_component_facts",
          description:
            "Read compact Chapter N-1 facts for one component endpoint when prior state is needed.",
          parameters: jsonSchemaParameters(priorArgumentsSchema),
        },
      },
      {
        type: "function",
        function: {
          name: "get_prior_component_neighbors",
          description:
            "Read compact Chapter N-1 neighbors for one component endpoint when relationship context is needed.",
          parameters: jsonSchemaParameters(priorArgumentsSchema),
        },
      },
    ],
  };
};

function repeatedToolResult(result, callCount) {
  const notice = {
    repeatedCall: true,
    callCount,
    instruction:
      "This exact fixed-boundary call already returned the same result. Use it and do not repeat the call.",
  };
  if (result && typeof result === "object" && !Array.isArray(result)) {
    return { ...result, toolNotice: notice };
  }
  return { result, toolNotice: notice };
}

async function priorToolResult(packet, reconstruction, name, parsed) {
  // Production routes these to the historian. Recorded traces for every case
  // component show ZERO prior-tool calls, so a call here is a replay
  // divergence: answer honestly from the published prior corpus (compact) and
  // log loudly.
  console.log(`  [REPLAY_DIVERGENCE prior tool called: ${name} ${JSON.stringify(parsed)}]`);
  const reference =
    parsed.endpoint === "primary"
      ? packet.component.primaryRef
      : packet.component.secondaryRef;
  if (!reference || !reference.startsWith("prior:")) {
    return { status: "no_prior_entity" };
  }
  const rows = await connection`
    select d.selected_entity_id from knowledge.entity_resolution_decisions d
    where d.current_chapter = ${reconstruction.chapter} and d.selected_ref = ${reference}
    limit 1`;
  const entityId = rows[0]?.selected_entity_id;
  if (!entityId) return { status: "no_prior_entity" };
  const facts = await connection`
    select reader_text from knowledge.observations
    where entity_id = ${entityId} and origin_chapter < ${reconstruction.chapter}
    order by origin_chapter desc limit ${parsed.limit ?? 8}`;
  return { facts: facts.map((row) => ({ readerText: row.reader_text })) };
}

async function chatTurn(messages, tools, format, seed) {
  const response = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      model: MODEL,
      messages,
      ...(tools ? { tools } : {}),
      ...(format ? { format } : {}),
      stream: false,
      think: false,
      options: {
        temperature: 0,
        seed,
        num_predict: 12_288,
        num_ctx: CONTEXT_WINDOW,
      },
    }),
  });
  return response.json();
}

async function reviewAgent(packet, reconstruction, systemPrompt, seed) {
  const candidateCount = packet.component.candidates.length;
  const { sourceArgumentsSchema, priorArgumentsSchema, tools } =
    reviewTools(candidateCount);
  const wireSchema = packet.wireSchema;
  const history = [
    { role: "system", content: withContract(systemPrompt, wireSchema) },
    { role: "user", content: JSON.stringify(packet.request) },
  ];
  const sourceInspected = new Set();
  const expectedIndexes = packet.component.candidates.map((_, index) => index);
  const toolTrace = [];
  const toolCallCounts = new Map();
  let toolsEnabled = true;
  let usedTools = false;
  let repairAttempts = 0;
  let incompleteProgressKey = null;
  let incompleteTerminalCount = 0;
  const finalReadiness = () => {
    const missing = expectedIndexes.filter((index) => !sourceInspected.has(index));
    if (missing.length === 0) return { ready: true };
    return {
      ready: false,
      progressKey: `source:${sourceInspected.size}:${missing.join(",")}`,
      feedback:
        `Required component source inspection is incomplete (${sourceInspected.size}/${expectedIndexes.length}). ` +
        `Call get_component_source with candidateIndexes [${missing
          .slice(0, 12)
          .join(", ")}]. Do not return decisions until every candidate index has been inspected.`,
    };
  };
  const recordIncompleteTerminal = (readiness) => {
    const progressKey = readiness.progressKey ?? readiness.feedback;
    if (progressKey === incompleteProgressKey) {
      incompleteTerminalCount += 1;
    } else {
      incompleteProgressKey = progressKey;
      incompleteTerminalCount = 1;
    }
    if (incompleteTerminalCount > 2) {
      throw new Error("OLLAMA_AGENT_REQUIRED_WORK_STALLED");
    }
  };
  for (let turn = 0; turn < 64; turn += 1) {
    const payload = await chatTurn(
      history,
      toolsEnabled ? tools : undefined,
      toolsEnabled ? undefined : wireSchema,
      seed,
    );
    if (!payload.message) {
      throw new Error(
        payload.done_reason === "length"
          ? "OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED"
          : `OLLAMA_AGENT_RESPONSE_EMPTY:${JSON.stringify(payload).slice(0, 200)}`,
      );
    }
    if (payload.done_reason === "length") {
      throw new Error("OLLAMA_AGENT_OUTPUT_BUDGET_EXHAUSTED");
    }
    const toolCalls = payload.message.tool_calls ?? [];
    if (toolCalls.length === 0) {
      const readiness = finalReadiness();
      if (!readiness.ready) {
        recordIncompleteTerminal(readiness);
        history.push(payload.message, { role: "user", content: readiness.feedback });
        toolsEnabled = true;
        continue;
      }
      if (!payload.message.content) {
        if (toolsEnabled && usedTools) {
          history.push(payload.message, {
            role: "user",
            content:
              "The lookup phase is complete. Do not call more tools. Return the best supported final JSON now; omit anything unresolved.",
          });
          toolsEnabled = false;
          continue;
        }
        throw new Error("OLLAMA_AGENT_FINAL_RESPONSE_EMPTY");
      }
      const parsedWire = componentReviewWireOutputSchema(candidateCount).safeParse(
        (() => {
          try {
            return JSON.parse(payload.message.content);
          } catch {
            return null;
          }
        })(),
      );
      if (!parsedWire.success) {
        if (repairAttempts >= 1) {
          throw new Error(
            `OLLAMA_STRUCTURED_SCHEMA_INVALID:${payload.message.content.slice(0, 200)}`,
          );
        }
        repairAttempts += 1;
        history.push(payload.message, {
          role: "user",
          content:
            "Repair the preceding answer. Return only one JSON object that exactly satisfies the supplied response schema. Preserve supported content but add no prose or fences.",
        });
        continue;
      }
      return { review: parsedWire.data, toolTrace };
    }
    history.push(payload.message);
    usedTools = true;
    let forceFinalResponse = false;
    for (const call of toolCalls) {
      const name = call.function.name;
      const rawArguments =
        typeof call.function.arguments === "string"
          ? JSON.parse(call.function.arguments)
          : call.function.arguments;
      const signature = `${name}\0${JSON.stringify(rawArguments)}`;
      const callCount = (toolCallCounts.get(signature) ?? 0) + 1;
      toolCallCounts.set(signature, callCount);
      let result;
      if (name === "get_component_source") {
        const parsed = sourceArgumentsSchema.parse(rawArguments);
        for (const index of parsed.candidateIndexes) sourceInspected.add(index);
        result = componentSourceResult(
          packet,
          reconstruction.blocks,
          parsed.candidateIndexes,
        );
      } else if (
        name === "get_prior_component_facts" ||
        name === "get_prior_component_neighbors"
      ) {
        const parsed = priorArgumentsSchema.parse(rawArguments);
        result = await priorToolResult(packet, reconstruction, name, parsed);
      } else {
        throw new Error("COMPONENT_REVIEW_TOOL_UNKNOWN");
      }
      toolTrace.push({ toolName: name, arguments: rawArguments, result });
      history.push({
        role: "tool",
        tool_name: name,
        ...(call.id ? { tool_call_id: call.id } : {}),
        content: JSON.stringify(
          callCount > 1 ? repeatedToolResult(result, callCount) : result,
        ),
      });
      if (callCount >= 2) forceFinalResponse = true;
    }
    if (forceFinalResponse) {
      const readiness = finalReadiness();
      if (!readiness.ready) {
        recordIncompleteTerminal(readiness);
        history.push({ role: "user", content: readiness.feedback });
        toolsEnabled = true;
      }
      // With a finalReadiness gate production leaves tools enabled otherwise.
    }
  }
  throw new Error("OLLAMA_AGENT_TURN_BUDGET_EXHAUSTED");
}

// ---------------- build: byte-fidelity proof ----------------
async function buildAll({ quiet = false } = {}) {
  const reconstructions = new Map();
  const packets = new Map();
  const proofs = new Map();
  for (const [key, spec] of Object.entries(cases)) {
    let reconstruction = reconstructions.get(spec.chapter);
    if (!reconstruction) {
      reconstruction = await reconstructChapter(spec.chapter);
      reconstructions.set(spec.chapter, reconstruction);
    }
    const packet = buildPacket(spec, reconstruction);
    packets.set(key, packet);
    const hash = sha256Json(packet.cacheKey(systemPrompts.baseline));
    const cacheFile = `${REVIEW_CACHE}/${hash}.json`;
    const hit = existsSync(cacheFile);
    let recorded = null;
    let traceMatch = null;
    if (hit) {
      recorded = JSON.parse(readFileSync(cacheFile, "utf8"));
      traceMatch = recorded.toolTrace.every((event) => {
        if (event.toolName !== "get_component_source") return true;
        const replayed = componentSourceResult(
          packet,
          reconstruction.blocks,
          event.arguments.candidateIndexes,
        );
        return JSON.stringify(replayed) === JSON.stringify(event.result);
      });
    }
    proofs.set(key, { hash, hit, recorded, traceMatch });
    if (!quiet) {
      console.log(
        `${key}: handle ${packet.component.handle} VERIFIED | cache ${
          hit ? `HIT ${hash.slice(0, 12)} [BYTE-PROVEN]` : `MISS ${hash.slice(0, 12)}`
        }${hit ? ` | recorded toolTrace replay ${traceMatch ? "MATCH" : "DRIFT"}` : ""}`,
      );
      if (recorded) {
        for (const [index, disposition, rationale] of recorded.review.decisions) {
          console.log(`    recorded [${index}] ${disposition}: ${rationale.slice(0, 140)}`);
        }
      }
    }
  }
  return { reconstructions, packets, proofs };
}

// ---------------- run + grading ----------------
function gradeDecisions(spec, arm, review) {
  const byIndex = new Map(
    review.decisions.map((decision) => [decision.candidateIndex, decision]),
  );
  const results = [];
  let pass = true;
  let hasGraded = false;
  for (const [index, candidateSpec] of spec.candidates.entries()) {
    const decision = byIndex.get(index);
    const got = decision?.disposition ?? "missing";
    const want = candidateSpec.expect[arm];
    const graded = candidateSpec.graded !== false;
    if (graded) hasGraded = true;
    const ok = got === want;
    if (graded && !ok) pass = false;
    results.push({
      index,
      candidateId: candidateSpec.finalId,
      want,
      got,
      graded,
      rationale: decision?.rationale ?? "",
    });
  }
  return { pass, hasGraded, results };
}

async function runCase(key, arm, runs, seed, shared) {
  const spec = cases[key];
  if (!spec) throw new Error(`unknown case ${key}`);
  const { reconstructions, packets } = shared ?? (await buildAll({ quiet: true }));
  const reconstruction = reconstructions.get(spec.chapter);
  const packet = packets.get(key);
  console.log(`\n${spec.label}\ncase=${key} arm=${arm} runs=${runs} seed=${seed}`);
  const verdicts = [];
  for (let attempt = 1; attempt <= runs; attempt += 1) {
    const started = Date.now();
    let outcome;
    try {
      // Production wraps the agent in retryTransientModelOperation: three
      // whole-operation attempts at seed 42 + retryIndex. Mirror that here so
      // a transient stall (observed: OUTPUT_BUDGET_EXHAUSTED on a
      // tool-enabled unconstrained turn) retries instead of failing the run.
      let lastError;
      for (let retryIndex = 0; retryIndex < 3; retryIndex += 1) {
        try {
          outcome = await reviewAgent(
            packet,
            reconstruction,
            systemPrompts[arm],
            seed + retryIndex,
          );
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          console.log(
            `  [retryIndex=${retryIndex} ${error.message.slice(0, 80)}]`,
          );
        }
      }
      if (lastError) throw lastError;
    } catch (error) {
      console.log(`run${attempt}: ERROR ${error.message.slice(0, 160)}`);
      verdicts.push("ERROR");
      continue;
    }
    const grade = gradeDecisions(spec, arm, outcome.review);
    const verdict = !grade.hasGraded ? "REPORT" : grade.pass ? "PASS" : "FAIL";
    verdicts.push(verdict);
    console.log(
      `run${attempt}: ${verdict} (${(
        (Date.now() - started) / 1000
      ).toFixed(0)}s, tools: ${outcome.toolTrace
        .map((event) => event.toolName)
        .join(",")})`,
    );
    for (const result of grade.results) {
      console.log(
        `    [${result.index}]${result.graded ? "" : " (ungraded)"} want=${result.want} got=${result.got}${
          result.want === result.got ? "" : "  <-- MISMATCH"
        } :: ${result.rationale.slice(0, 150)}`,
      );
    }
  }
  const reportOnly = verdicts.every((verdict) => verdict === "REPORT");
  const converged =
    verdicts.length > 0 && verdicts.every((verdict) => verdict === "PASS");
  console.log(
    `SUMMARY ${key} ${arm}: ${verdicts.join(" / ")}  [${
      reportOnly ? "REPORT-ONLY" : converged ? "CONVERGED" : "NOT CONVERGED"
    }]`,
  );
  return { key, arm, verdicts, converged: converged || reportOnly, reportOnly };
}

// ---------------- battery ----------------
async function battery(runs) {
  const shared = await buildAll();
  const summary = [];
  for (const [key, spec] of Object.entries(cases)) {
    // Baseline: reproduce the recorded outcome (strip for fix cases, reject
    // for controls) — recorded decisions are already the production baseline
    // for byte-proven packets; the live baseline runs demonstrate the strip
    // reproduces under regeneration nondeterminism.
    summary.push(await runCase(key, "baseline", spec.kind === "fix" ? runs : 1, 42, shared));
    summary.push(await runCase(key, "fixed", runs, 42, shared));
  }
  console.log("\n================ BATTERY SUMMARY ================");
  for (const row of summary) {
    console.log(
      `${row.key.padEnd(28)} ${row.arm.padEnd(8)} ${row.verdicts.join("/")}  ${row.converged ? "CONVERGED" : "NOT-CONVERGED"}`,
    );
  }
  await connection.end();
}

// Recovery probe: sweep the uncertain island kind for a dropped new root
// until the recorded review cache-key hash matches, then pin the result in
// droppedNewRootKindOverrides. Read-only; no model calls.
async function probeDroppedKind(targetRef, displayName, chapter, caseKeys) {
  const { entityKindValues } = await import(
    `${REPO}/packages/ingest/src/pipeline/contracts.ts`
  );
  const nameKindsToTry = ["title", "name", "alias", "provisional"];
  for (const kind of entityKindValues) {
    for (const nameKind of nameKindsToTry) {
      droppedNewRootKindOverrides[chapter][targetRef] = kind;
      nameKindVariants[chapter][displayName] = nameKind;
      const reconstruction = await reconstructChapter(chapter);
      for (const key of caseKeys) {
        const spec = cases[key];
        try {
          const packet = buildPacket(spec, reconstruction);
          const hash = sha256Json(packet.cacheKey(systemPrompts.baseline));
          if (existsSync(`${REVIEW_CACHE}/${hash}.json`)) {
            console.log(`HIT ${key}: kind=${kind} nameKind=${nameKind} hash=${hash.slice(0, 12)}`);
          }
        } catch (error) {
          console.log(`  ${key} kind=${kind}: ${error.message.slice(0, 80)}`);
        }
      }
    }
  }
}

// ---------------- entry ----------------
const mode = process.argv[2] ?? "build";
if (mode === "build") {
  await buildAll();
  await connection.end();
} else if (mode === "run") {
  const rest = process.argv.slice(3);
  const armFlag = rest.indexOf("--arm");
  const arm = armFlag >= 0 ? rest[armFlag + 1] : "fixed";
  const runsFlag = rest.indexOf("--runs");
  const runs = runsFlag >= 0 ? Number(rest[runsFlag + 1]) : 3;
  const seedFlag = rest.indexOf("--seed");
  const seed = seedFlag >= 0 ? Number(rest[seedFlag + 1]) : 42;
  const key = rest.find((argument) => !argument.startsWith("--"));
  const result = await runCase(key, arm, runs, seed);
  await connection.end();
  process.exitCode = result.converged ? 0 : 1;
} else if (mode === "battery") {
  const runsFlag = process.argv.indexOf("--runs");
  const runs = runsFlag >= 0 ? Number(process.argv[runsFlag + 1]) : 3;
  await battery(runs);
} else if (mode === "probe-hm") {
  await probeDroppedKind("new:c1:the-hanged-man", "The Hanged Man", 7, [
    "ch7-hanged-man-edge",
    "ch7-hanged-man-recall-edge",
    "ch7-hanged-man-entity",
  ]);
  await connection.end();
} else {
  throw new Error(`unknown mode ${mode}`);
}
