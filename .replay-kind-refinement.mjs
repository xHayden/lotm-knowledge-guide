// Kind-refinement channel replay for the chapter identity reviewer.
//
// Validates the deferred design (jobs/81ef6fc6 rootfix agent2): add an
// optional `kind` to identity review's newObjectGroupSchema and
// priorObjectGroupSchema so the chapter reviewer may refine entity kind on
// later mentions, with zero new model calls. The design was deferred because
// the review agent has a documented schema-compliance stall history and no
// live replay was run. This harness closes that gap.
//
// Faithful-replay construction:
// - Inputs are reconstructed from the CURRENT rebuild's recorded artifacts:
//   the identity-review cache artifact for a chapter stores the complete
//   inspect_chapter_referents tool results (manifest, draftAssignment,
//   exactEvidence, sourceContext) the production model actually saw, and
//   knowledge.entity_resolution_decisions + historian_tool_invocations
//   recover per-referent candidate sets, candidate handles, initial resolver
//   decisions, and the candidate-handle -> entity-id mapping the Historian
//   held in memory.
// - The agent loop itself is NOT reimplemented: identity-review.ts is copied
//   verbatim into .data/kind-refinement-replay/ with only (a) absolute import
//   specifiers, (b) a REPLAY_CACHE_DIR override so replay artifacts never
//   touch the production cache, and (c) for the "extended" arm, the design's
//   exact diff (optional kind on both group schemas + one prompt paragraph).
//   Items, draft decisions, manifests, tool payloads, key order, prompts,
//   seed (42), context window, and readiness gating are all produced by the
//   production code path.
// - `verify` proves reconstruction fidelity byte-for-byte against the
//   recorded tool results before any model call is spent.
//
// Usage:
//   bun .replay-kind-refinement.mjs snapshot 7 14 21   # freeze fixtures from DB + cache
//   bun .replay-kind-refinement.mjs verify 7           # byte-diff rebuilt inputs vs recorded
//   bun .replay-kind-refinement.mjs patch              # build baseline/extended module copies
//                                                      # + successor arms: post-accept, accept-args
//   bun .replay-kind-refinement.mjs run 7 baseline 1   # one live replay run (per-process)
//   bun .replay-kind-refinement.mjs report             # aggregate result table
//
// Runs are scored at ENTITY level (partition equivalence to the recorded
// accepted partition; prior roots compared by persistent entity id), 3 runs
// per case, unanimous pass only (AGENTS.md).

import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  readdirSync,
} from "node:fs";
import { pathToFileURL } from "node:url";

const REPO = "/Users/haydencarpenter/Books/LOTM/knowledge-tracker";
const CASES = `${REPO}/.data/replay-fixtures/.replay-kind-refinement-cases.json`;
const WORKDIR = `${REPO}/.data/kind-refinement-replay`;
const DB_URL = "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const OLLAMA_CONFIG = {
  LLM_CHAT_PROVIDER: "ollama",
  OLLAMA_BASE_URL: "http://127.0.0.1:11434",
  OLLAMA_EXTRACTION_MODEL: "gemma4:26b-mlx",
};

const ARTIFACT_BY_CHAPTER = {
  7: "ed3fb54786e897f871316a8df8ab88ea28d9e187c0b138f3144b61cbc92380e8.json",
  14: "5d9f503c372a8a6ac96078fb87bfb935c6f94482b8335ec6dfcb3eac6169b4f2.json",
  21: "ba9ea800e77867c4efe05a18e016bae4120291e8ac2e33717a7152fa7af4e3fa.json",
};

const command = process.argv[2];

function loadCases() {
  return JSON.parse(readFileSync(CASES, "utf8"));
}

// ---------------------------------------------------------------------------
// snapshot: freeze the fixture for a chapter from DB audit rows + cache trace
// ---------------------------------------------------------------------------
async function snapshot(chapters) {
  const { createDatabase } = await import(
    `${REPO}/packages/db/src/index.ts`
  );
  const { connection } = createDatabase(DB_URL);
  const cases = existsSync(CASES) ? loadCases() : { chapters: {} };
  for (const chapter of chapters) {
    const artifactFile = ARTIFACT_BY_CHAPTER[chapter];
    if (!artifactFile) throw new Error(`no artifact mapped for chapter ${chapter}`);
    const artifact = JSON.parse(
      readFileSync(
        `${REPO}/.data/identity-review-cache/${artifactFile}`,
        "utf8",
      ),
    );
    const pages = artifact.toolTrace.filter(
      (t) => t.toolName === "inspect_chapter_referents",
    );
    // Union in offset order; duplicates (re-inspections) keep first occurrence.
    const recordedReferents = [];
    const seen = new Set();
    for (const page of pages) {
      for (const referent of page.result.referents) {
        if (seen.has(referent.referentHandle)) continue;
        seen.add(referent.referentHandle);
        recordedReferents.push(referent);
      }
    }
    recordedReferents.sort(
      (a, b) =>
        Number(a.referentHandle.slice(1)) - Number(b.referentHandle.slice(1)),
    );

    const blocks = (
      await connection`
        select b.block_id, b.block_order, b.kind, b.exact_text, b.start_code_point
        from source.source_blocks b
        join source.documents d on d.id = b.document_id
        where d.canonical_chapter = ${chapter}
        order by b.block_order`
    ).map((b) => ({
      id: b.block_id,
      order: b.block_order,
      kind: b.kind,
      text: b.exact_text,
      startCodePoint: b.start_code_point,
    }));

    const auditRows = await connection`
      select d.*, i.result as invocation_result
      from knowledge.entity_resolution_decisions d
      join knowledge.historian_tool_invocations i
        on i.id = d.candidate_tool_invocation_id
      where d.current_chapter = ${chapter}
      order by d.created_at`;
    if (auditRows.length !== recordedReferents.length) {
      throw new Error(
        `chapter ${chapter}: ${auditRows.length} audit rows vs ${recordedReferents.length} recorded referents`,
      );
    }

    const consumed = new Set();
    const referents = recordedReferents.map((recorded) => {
      const row = auditRows.find(
        (candidate, index) =>
          !consumed.has(index) &&
          candidate.block_id === recorded.proposedDesignation.blockId &&
          candidate.proposed_name === recorded.proposedDesignation.text &&
          candidate.evidence_quote === recorded.exactEvidence.evidenceQuote &&
          candidate.proposed_kind === recorded.proposedDesignation.kind,
      );
      if (!row) {
        throw new Error(
          `chapter ${chapter}: no audit row for ${recorded.referentHandle} ${recorded.proposedDesignation.text}`,
        );
      }
      consumed.add(auditRows.indexOf(row));
      const priorCandidates = row.candidate_set
        .filter((card) => card.source === "prior_chapter")
        .map(({ source, nameContainment, sameEvidence, ...card }) => card);
      // Cross-check against the recorded manifest (order + display fields).
      const recordedPriors = recorded.priorCorpusTargets;
      if (recordedPriors.length !== priorCandidates.length) {
        throw new Error(
          `chapter ${chapter} ${recorded.referentHandle}: prior count mismatch`,
        );
      }
      for (const [index, target] of recordedPriors.entries()) {
        const card = priorCandidates[index];
        for (const key of [
          "name",
          "nameKind",
          "matchedDesignation",
          "kind",
          "firstKnownChapter",
          "exactMatch",
          "lexicalMatch",
          "semanticDistance",
          "excerpt",
        ]) {
          if (JSON.stringify(target[key]) !== JSON.stringify(card[key])) {
            throw new Error(
              `chapter ${chapter} ${recorded.referentHandle} prior[${index}].${key} mismatch: ${JSON.stringify(target[key])} vs ${JSON.stringify(card[key])}`,
            );
          }
        }
      }
      const entityIdByHandle = {};
      for (const [index, candidate] of (
        row.invocation_result.candidates ?? []
      ).entries()) {
        entityIdByHandle[`candidate:${index}`] = candidate.entityRef;
      }
      return {
        handle: recorded.referentHandle,
        manifest: {
          referentHandle: recorded.referentHandle,
          proposedDesignation: recorded.proposedDesignation,
          priorCorpusTargets: recorded.priorCorpusTargets,
        },
        draftAssignment: recorded.draftAssignment,
        exactEvidence: recorded.exactEvidence,
        sourceContext: recorded.sourceContext,
        audit: {
          referentCandidateId: row.referent_candidate_id,
          blockId: row.block_id,
          decision: row.decision,
          designationKind: row.designation_kind,
          selectedCandidateHandle: row.selected_candidate_handle,
          selectedRef: row.selected_ref,
          selectedEntityId: row.selected_entity_id,
          invocationId: row.candidate_tool_invocation_id,
        },
        priorCandidateSetId: `resolution-set:${row.candidate_tool_invocation_id}`,
        priorCandidates,
        entityIdByHandle,
      };
    });

    cases.chapters[chapter] = {
      chapter,
      artifactFile,
      frozenAt: new Date().toISOString(),
      blocks,
      referents,
      recordedDecisions: artifact.review.decisions,
      recordedToolSequence: artifact.toolTrace.map((t) => t.toolName),
    };
    console.log(
      `chapter ${chapter}: froze ${referents.length} referents, ${blocks.length} blocks`,
    );
  }
  writeFileSync(CASES, JSON.stringify(cases));
  await connection.end();
}

// ---------------------------------------------------------------------------
// assignment reconstruction (shared by verify + run)
// ---------------------------------------------------------------------------
function buildAssignments(fixture) {
  const refByHandle = new Map();
  for (const referent of fixture.referents) {
    const isNew = referent.draftAssignment.decision === "new";
    refByHandle.set(
      referent.handle,
      isNew && referent.audit.selectedRef
        ? referent.audit.selectedRef
        : `replay-ref:${referent.handle}`,
    );
  }
  let maxPriorIndex = -1;
  for (const referent of fixture.referents) {
    const match = /^prior:(\d+)$/.exec(referent.audit.selectedRef ?? "");
    if (match) maxPriorIndex = Math.max(maxPriorIndex, Number(match[1]));
  }
  const assignments = fixture.referents.map((referent) => {
    const draft = referent.draftAssignment;
    const entity = {
      ref: refByHandle.get(referent.handle),
      candidateId: referent.audit.referentCandidateId,
      preferredName: referent.manifest.proposedDesignation.text,
      kind: referent.manifest.proposedDesignation.kind,
      nameKind: referent.manifest.proposedDesignation.designationKind,
      blockId: referent.manifest.proposedDesignation.blockId,
      evidenceQuote: referent.exactEvidence.evidenceQuote,
    };
    let initialDecision;
    let initialTarget = null;
    let initialPriorReference = null;
    if (draft.decision === "unresolved") {
      initialDecision = {
        referentId: entity.candidateId,
        decision: "unresolved",
        candidateHandle: null,
        designationKind: null,
      };
    } else if (draft.decision === "new") {
      initialDecision = {
        referentId: entity.candidateId,
        decision: "new",
        candidateHandle: null,
        designationKind: draft.designationKind,
      };
    } else {
      const selectedHandle = referent.audit.selectedCandidateHandle;
      initialDecision = {
        referentId: entity.candidateId,
        decision: "existing",
        candidateHandle: selectedHandle,
        designationKind: draft.designationKind,
      };
      const prior = referent.priorCandidates.find(
        (candidate) => candidate.candidateHandle === selectedHandle,
      );
      if (prior) {
        initialTarget = {
          ref: referent.audit.selectedRef,
          preferredName: prior.name,
          kind: prior.kind,
          nameKind: prior.nameKind,
        };
        initialPriorReference = {
          currentMention: entity.preferredName,
          blockId: entity.blockId,
          receiptId: referent.audit.selectedRef,
          knownName: prior.name,
          knownKind: prior.kind,
          knownNameKind: prior.nameKind,
        };
      } else {
        // Current-chapter target: draft builder chains through selectedRef.
        initialTarget = {
          ref: referent.audit.selectedRef,
          preferredName: entity.preferredName,
          kind: entity.kind,
          nameKind: entity.nameKind,
        };
      }
    }
    return {
      entity,
      context: referent.sourceContext,
      priorCandidateSetId: referent.priorCandidateSetId,
      priorCandidates: referent.priorCandidates,
      initialDecision,
      initialTarget,
      initialPriorReference,
    };
  });
  return { assignments, priorReferenceOffset: maxPriorIndex + 1 };
}

function buildHistorianStub(fixture, log) {
  const entityByKey = new Map();
  for (const referent of fixture.referents) {
    for (const [handle, entityId] of Object.entries(
      referent.entityIdByHandle,
    )) {
      entityByKey.set(`${referent.priorCandidateSetId}\0${handle}`, entityId);
    }
  }
  let receipts = 0;
  return {
    resolutionCandidateEntityId: (setId, handle) =>
      entityByKey.get(`${setId}\0${handle}`),
    resolutionCandidateName: (setId, handle) => {
      const referent = fixture.referents.find(
        (r) => r.priorCandidateSetId === setId,
      );
      return referent?.priorCandidates.find(
        (c) => c.candidateHandle === handle,
      )?.name;
    },
    issueResolutionReceipt: async () => `replay-receipt:${(receipts += 1)}`,
    bindReferenceAlias: () => {},
    // inspect_prior_target support. No recorded production run in the corpus
    // ever invoked it (0 calls across 24 chapters); if a replay run does, we
    // serve published prior facts read-only and flag the run so the fidelity
    // boundary is explicit in the results.
    call: async (name, args) => {
      log.inspectPriorCalls.push({ name, args });
      const { createDatabase } = await import(
        `${REPO}/packages/db/src/index.ts`
      );
      const { connection } = createDatabase(DB_URL);
      try {
        if (name === "get_prior_entity_facts") {
          const facts = await connection`
            select id as "factRef", visible_from_chapter as chapter,
                   reader_text as text, epistemic_status as status
            from knowledge.observations
            where entity_id = ${args.entityRef}
              and publication_state = 'published'
              and visible_from_chapter < ${log.chapter}
            order by visible_from_chapter desc
            limit ${args.limit ?? 8}`;
          return {
            status: "ok",
            entityRef: args.entityRef,
            facts: facts.map((f) => ({ ...f, factKind: "observation" })),
          };
        }
        if (name === "get_prior_neighbors") {
          const neighbors = await connection`
            select id as "edgeRef", predicate, reader_text as text,
                   visible_from_chapter as chapter
            from knowledge.relationship_observations
            where (subject_entity_id = ${args.entityRef}
                   or object_entity_id = ${args.entityRef})
              and publication_state = 'published'
              and visible_from_chapter < ${log.chapter}
            order by visible_from_chapter desc
            limit ${args.limit ?? 8}`;
          return { status: "ok", entityRef: args.entityRef, neighbors };
        }
        throw new Error(`replay historian: unsupported tool ${name}`);
      } finally {
        await connection.end();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// verify: rebuild items/draft through PRODUCTION builders, diff vs recorded
// ---------------------------------------------------------------------------
async function verify(chapter) {
  const fixture = loadCases().chapters[chapter];
  const { buildChapterAssignmentReviewItems, buildDraftChapterAssignmentDecisions } =
    await import(
      `${REPO}/packages/ingest/src/pipeline/identity-review.ts`
    );
  const { assignments } = buildAssignments(fixture);
  const items = buildChapterAssignmentReviewItems(assignments, fixture.blocks);
  const draft = buildDraftChapterAssignmentDecisions(items);
  const draftByHandle = new Map(draft.map((d) => [d.referentHandle, d]));
  let mismatches = 0;
  for (const [index, referent] of fixture.referents.entries()) {
    const item = items[index];
    const checks = [
      ["handle", item.handle, referent.handle],
      [
        "manifest",
        JSON.stringify(item.manifest),
        JSON.stringify(referent.manifest),
      ],
      [
        "draft",
        JSON.stringify(draftByHandle.get(referent.handle)),
        JSON.stringify(referent.draftAssignment),
      ],
      [
        "context",
        JSON.stringify(item.assignment.context),
        JSON.stringify(referent.sourceContext),
      ],
      [
        "evidence",
        JSON.stringify({
          blockId: item.assignment.entity.blockId,
          evidenceQuote: item.assignment.entity.evidenceQuote,
        }),
        JSON.stringify(referent.exactEvidence),
      ],
    ];
    for (const [label, actual, expected] of checks) {
      if (actual !== expected) {
        mismatches += 1;
        console.log(`MISMATCH ${referent.handle} ${label}`);
        console.log(`  rebuilt : ${String(actual).slice(0, 400)}`);
        console.log(`  recorded: ${String(expected).slice(0, 400)}`);
      }
    }
  }
  console.log(
    mismatches === 0
      ? `chapter ${chapter}: FAITHFUL — ${items.length} referents byte-identical (manifest, draft, context, evidence)`
      : `chapter ${chapter}: ${mismatches} MISMATCHES`,
  );
  return mismatches === 0;
}

// ---------------------------------------------------------------------------
// patch: build baseline/extended module copies (production loop, absolute
// imports, replay cache dir; extended = the design's exact schema+prompt diff)
// ---------------------------------------------------------------------------
const KIND_PROMPT_PARAGRAPH = `Each object group also carries one object kind shown in its manifests. When the
kind currently shown for a group's object is unknown or other, and the
inspected chapter source explicitly establishes that object's category, set
kind to that category on the replacement group in revise_identity_components.
A group whose only correction is this kind value still counts as a changed
component: revise it with its members and classifications otherwise unchanged.
Never set kind on an object whose shown kind is already specific, and never
infer a kind the source does not explicitly establish; a name recited in a
ritual does not by itself establish a deity, mythical figure, authority, or
object of worship. Omit kind otherwise.

`;

// Correction variant: identical except specific-but-contradicted kinds may be
// corrected. Measures whether the channel COULD also fix wrong specifics
// (the Eye-of-the-Spirit class) without churning correct ones.
const KIND_PROMPT_PARAGRAPH_CORRECT = `Each object group also carries one object kind shown in its manifests. When
the inspected chapter source explicitly establishes a group's object category
and the kind currently shown for that object is unknown, other, or explicitly
contradicted by that source, set kind to the established category on the
replacement group in revise_identity_components. A group whose only
correction is this kind value still counts as a changed component: revise it
with its members and classifications otherwise unchanged. Keep every shown
kind the source supports or does not contradict, and never infer a kind the
source does not explicitly establish; a name recited in a ritual does not by
itself establish a deity, mythical figure, authority, or object of worship.
Omit kind otherwise.

`;

function patchModules() {
  mkdirSync(WORKDIR, { recursive: true });
  const sourcePath = `${REPO}/packages/ingest/src/pipeline/identity-review.ts`;
  let source = readFileSync(sourcePath, "utf8");
  const replaceOnce = (haystack, needle, replacement, label) => {
    const count = haystack.split(needle).length - 1;
    if (count !== 1) {
      throw new Error(`patch anchor "${label}" matched ${count} times`);
    }
    return haystack.replace(needle, replacement);
  };
  // absolute import specifiers so the copy resolves from .data/
  for (const [specifier, absolute] of [
    ['"../config"', `"${REPO}/packages/ingest/src/config.ts"`],
    ['"../epub/contracts"', `"${REPO}/packages/ingest/src/epub/contracts.ts"`],
    ['"../lib/cache"', `"${REPO}/packages/ingest/src/lib/cache.ts"`],
    ['"../lib/hash"', `"${REPO}/packages/ingest/src/lib/hash.ts"`],
    ['"./contracts"', `"${REPO}/packages/ingest/src/pipeline/contracts.ts"`],
    ['"./historian"', `"${REPO}/packages/ingest/src/pipeline/historian.ts"`],
    [
      '"./identity-resolution"',
      `"${REPO}/packages/ingest/src/pipeline/identity-resolution.ts"`,
    ],
    ['"./ollama"', `"${REPO}/packages/ingest/src/pipeline/ollama.ts"`],
  ]) {
    source = replaceOnce(source, specifier, absolute, specifier);
  }
  // replay cache dir override — never touch the production cache
  source = replaceOnce(
    source,
    `const identityReviewCacheDirectory = new URL(
  "../../../../.data/identity-review-cache/",
  import.meta.url,
);`,
    `const identityReviewCacheDirectory = new URL(
  process.env.REPLAY_CACHE_DIR ??
    "../../../../.data/identity-review-cache/",
  import.meta.url,
);`,
    "cache directory",
  );
  const baselinePath = `${WORKDIR}/identity-review.baseline.ts`;
  writeFileSync(baselinePath, source);

  // extended arm: the design's diff, nothing else
  let extended = source;
  extended = replaceOnce(
    extended,
    `import {
  extractionOutputSchema,
  type ExtractionOutput,
}`,
    `import {
  entityKindValues,
  extractionOutputSchema,
  type ExtractionOutput,
}`,
    "contracts import",
  );
  extended = replaceOnce(
    extended,
    `  const newObjectGroupSchema = z.object({
    anchorReferentHandle: referentHandleSchema,
    members: z
      .array(partitionMemberSchema)
      .min(1)
      .max(items.length),
    rationale: z.string().trim().min(1),
  });`,
    `  const newObjectGroupSchema = z.object({
    anchorReferentHandle: referentHandleSchema,
    members: z
      .array(partitionMemberSchema)
      .min(1)
      .max(items.length),
    rationale: z.string().trim().min(1),
    kind: z.enum(entityKindValues).optional(),
  });`,
    "newObjectGroupSchema",
  );
  extended = replaceOnce(
    extended,
    `  const priorObjectGroupSchema = z.object({
    anchorReferentHandle: referentHandleSchema,
    priorTargetHandle: priorTargetHandleSchema,
    members: z
      .array(partitionMemberSchema)
      .min(1)
      .max(items.length),
    rationale: z.string().trim().min(1),
  });`,
    `  const priorObjectGroupSchema = z.object({
    anchorReferentHandle: referentHandleSchema,
    priorTargetHandle: priorTargetHandleSchema,
    members: z
      .array(partitionMemberSchema)
      .min(1)
      .max(items.length),
    rationale: z.string().trim().min(1),
    kind: z.enum(entityKindValues).optional(),
  });`,
    "priorObjectGroupSchema",
  );
  // schema-only arm: the design's schema diff with NO prompt change, to
  // isolate whether the stall trigger is the schema or the prompt paragraph.
  writeFileSync(`${WORKDIR}/identity-review.schema-only.ts`, extended);

  // v2 arm: same schema; kind instruction integrated into workflow step 4
  // (where revision behavior is described) instead of a standalone paragraph.
  const STEP4_ANCHOR = ` The controller preserves every
   unselected component byte-for-byte, rejects partial coverage or outsiders,
   and returns the normalized changed components. Inspect that result before
   making another revision or accepting it on a later turn.`;
  const STEP4_KIND = `${STEP4_ANCHOR}
   A component is also wrong when the kind shown for its object is unknown or
   other while the inspected source explicitly establishes its category:
   revise that component with members unchanged and set kind to the
   established category on its group. Never set kind on an object whose shown
   kind is already specific, and never infer a kind the source does not
   explicitly establish; a name recited in a ritual does not by itself
   establish a deity, mythical figure, authority, or object of worship.`;
  const v2 = replaceOnce(
    extended,
    STEP4_ANCHOR,
    STEP4_KIND,
    "workflow step 4 (v2 arm)",
  );
  writeFileSync(`${WORKDIR}/identity-review.extended-v2.ts`, v2);

  // v2-correct arm: v2 wording, but specific-but-contradicted kinds may also
  // be corrected (the Eye-of-the-Spirit class).
  const STEP4_KIND_CORRECT = `${STEP4_ANCHOR}
   A component is also wrong when the inspected source explicitly establishes
   its object's category while the kind shown for that object is unknown,
   other, or explicitly contradicted by that source: revise that component
   with members unchanged and set kind to the established category on its
   group. Keep every shown kind the source supports or does not contradict,
   and never infer a kind the source does not explicitly establish; a name
   recited in a ritual does not by itself establish a deity, mythical figure,
   authority, or object of worship.`;
  const v2correct = replaceOnce(
    extended,
    STEP4_ANCHOR,
    STEP4_KIND_CORRECT,
    "workflow step 4 (v2-correct arm)",
  );
  writeFileSync(
    `${WORKDIR}/identity-review.extended-v2-correct.ts`,
    v2correct,
  );

  // v3 arm: v2 wording + the prior root's STORED kind surfaced in the
  // review_identity_draft component projection (mechanical display of a
  // stored enum — today the stored kind is visible only in the paging
  // manifests, never at the accept/revise decision point).
  const ROOT_PROJECTION_ANCHOR = `      if (target.kind === "prior_candidate") {
        return {
          source: "prior_corpus" as const,
          targetHandle: priorObjectHandle(target),
          name: target.name,
        };
      }`;
  const v3 = replaceOnce(
    v2,
    ROOT_PROJECTION_ANCHOR,
    `      if (target.kind === "prior_candidate") {
        return {
          source: "prior_corpus" as const,
          targetHandle: priorObjectHandle(target),
          name: target.name,
          kind: target.objectKind,
        };
      }`,
    "root kind projection (v3 arm)",
  );
  writeFileSync(`${WORKDIR}/identity-review.extended-v3.ts`, v3);

  const v3correct = replaceOnce(
    replaceOnce(
      extended,
      STEP4_ANCHOR,
      STEP4_KIND_CORRECT,
      "workflow step 4 (v3-correct arm)",
    ),
    ROOT_PROJECTION_ANCHOR,
    `      if (target.kind === "prior_candidate") {
        return {
          source: "prior_corpus" as const,
          targetHandle: priorObjectHandle(target),
          name: target.name,
          kind: target.objectKind,
        };
      }`,
    "root kind projection (v3-correct arm)",
  );
  writeFileSync(
    `${WORKDIR}/identity-review.extended-v3-correct.ts`,
    v3correct,
  );

  const correct = replaceOnce(
    extended,
    "Use this exact workflow:",
    `${KIND_PROMPT_PARAGRAPH_CORRECT}Use this exact workflow:`,
    "prompt paragraph (correct arm)",
  );
  extended = replaceOnce(
    extended,
    "Use this exact workflow:",
    `${KIND_PROMPT_PARAGRAPH}Use this exact workflow:`,
    "prompt paragraph",
  );
  const extendedPath = `${WORKDIR}/identity-review.extended.ts`;
  writeFileSync(extendedPath, extended);
  const correctPath = `${WORKDIR}/identity-review.extended-correct.ts`;
  writeFileSync(correctPath, correct);

  // -------------------------------------------------------------------------
  // Successor candidate arms (after the revise-channel design was rejected):
  //
  // post-accept (Candidate A): the agent loop is byte-identical to baseline.
  //   After the loop completes and every acceptance invariant holds, ONE
  //   dedicated non-tool structured call (constrained response format) offers
  //   the accepted partition's unknown/other-kind roots with designations and
  //   local evidence contexts and returns {refinements:[{targetHandle,kind}]}.
  //   Mechanical guards: only unknown/other roots are offered (enum), kinds
  //   apply monotone (unknown->specific only), one refinement per root, and a
  //   terminal call failure records zero refinements without failing review.
  //
  // accept-args (Candidate B): zero new calls. kindRefinements rides the
  //   accept_identity_partition tool arguments (flat list, no partition
  //   semantics); the controller applies a tolerant mechanical guard (never
  //   Zod-rejects the accept call for a malformed refinement) and echoes
  //   accepted/dropped refinements in the tool result. Root kinds are
  //   surfaced in the partition projections so the refinable set is visible
  //   at the decision point (without this, mixed-kind new roots like ch14
  //   Daly are mechanically undiscoverable to the model).
  //
  // Both arms share one deterministic root-kind computation mirroring
  // materializedNewKind (identity-review.ts): prior roots use the stored
  // kind; new roots use the single-specific-member rule, else unknown.
  // -------------------------------------------------------------------------
  const KIND_LEXICON =
    "A nation, kingdom, empire, or republic is a place; a Beyonder pathway or a Sequence persona such as Spectator or Sailor is a sequence or the bearer's identity, never a potion; a language or tongue is a language.";
  const CONTRACTS_IMPORT_ANCHOR = `import {
  extractionOutputSchema,
  type ExtractionOutput,
}`;
  const CONTRACTS_IMPORT_KIND = `import {
  entityKindValues,
  extractionOutputSchema,
  type ExtractionOutput,
}`;
  const EMPTY_SCHEMA_ANCHOR = `  const emptyArgumentsSchema = z.object({});`;
  const SHARED_HELPERS = `  const emptyArgumentsSchema = z.object({});
  const kindRefinementSpecific = (kind: string) =>
    kind !== "unknown" && kind !== "other";
  const priorRootKindByHandle = () => {
    const kinds = new Map<string, string>();
    for (const item of items) {
      for (const target of item.targets.values()) {
        if (target.kind !== "prior_candidate") continue;
        const handle = priorObjectReviewHandle(target);
        if (!kinds.has(handle)) kinds.set(handle, target.objectKind);
      }
    }
    return kinds;
  };
  const effectiveRootKind = (
    component: {
      root: { source: string; targetHandle: string };
      members: Array<{ objectKind: string }>;
    },
    priorKinds: Map<string, string>,
  ): string => {
    if (component.root.source === "prior_corpus") {
      return priorKinds.get(component.root.targetHandle) ?? "unknown";
    }
    const specific = new Set(
      component.members
        .map((member) => member.objectKind)
        .filter(kindRefinementSpecific),
    );
    return specific.size === 1 ? [...specific][0]! : "unknown";
  };`;

  // ---- Candidate A: post-accept ----
  let postAccept = replaceOnce(
    source,
    CONTRACTS_IMPORT_ANCHOR,
    CONTRACTS_IMPORT_KIND,
    "contracts import (post-accept)",
  );
  postAccept = replaceOnce(
    postAccept,
    `  structuredAgentChat,
  structuredAgentContextWindow,`,
    `  structuredAgentChat,
  structuredChat,
  structuredAgentContextWindow,`,
    "ollama import (post-accept)",
  );
  postAccept = replaceOnce(
    postAccept,
    EMPTY_SCHEMA_ANCHOR,
    SHARED_HELPERS,
    "helpers (post-accept)",
  );
  const POST_ACCEPT_PROMPT_CONST = `const kindRefinementSystemPrompt = [
  "The identity partition for one private fiction chapter was just accepted and is final.",
  "Each listed object is one accepted object whose recorded category is still unknown or other; its designations and the exact chapter evidence that mentions it are supplied.",
  "When that evidence explicitly establishes the object's category, return one refinement with that object's targetHandle and the established category.",
  "When the evidence does not explicitly establish a category, omit the object or return kind \\"unknown\\" for it.",
  "Never infer a category the evidence does not explicitly establish; a name recited in a ritual does not by itself establish a deity, mythical figure, authority, or object of worship.",
  ${JSON.stringify(KIND_LEXICON)},
  "Refinements never change the partition, designations, or evidence. Return {\\"refinements\\":[]} when nothing is explicitly established.",
].join(" ");`;
  postAccept = replaceOnce(
    postAccept,
    "action.\n`.trim();",
    `action.\n\`.trim();\n\n${POST_ACCEPT_PROMPT_CONST}`,
    "refinement prompt const (post-accept)",
  );
  postAccept = replaceOnce(
    postAccept,
    `            const review = reviewOutputSchema.parse({ decisions });
            return { review, toolTrace };`,
    `            const review = reviewOutputSchema.parse({ decisions });
            // Candidate A: one dedicated post-acceptance structured call
            // (no tools; constrained response format) over the accepted
            // partition's unknown/other-kind roots. Mechanical guards: only
            // unknown/other roots are offered; returned kinds apply monotone
            // (unknown -> specific only); one refinement per root; terminal
            // call failure records zero refinements and never fails review.
            const kindPriorKinds = priorRootKindByHandle();
            const kindComponents = assignmentPartitionComponents(
              items,
              decisions,
              priorObjectReviewHandle,
              reviewedDesignationKinds,
            );
            const refinableRoots = kindComponents.flatMap((component) => {
              if (
                component.root.source !== "new" &&
                component.root.source !== "prior_corpus"
              ) {
                return [];
              }
              const currentKind = effectiveRootKind(
                component,
                kindPriorKinds,
              );
              if (kindRefinementSpecific(currentKind)) return [];
              const anchorMember = component.members.find(
                (member) =>
                  member.referentHandle === component.root.targetHandle,
              );
              const evidenceKeys = new Set<string>();
              const evidence = component.members.flatMap((member) => {
                const entry = {
                  designation: member.designation,
                  evidenceQuote: member.exactEvidence.evidenceQuote,
                  sourceContext:
                    itemByHandle.get(member.referentHandle)?.assignment
                      .context ?? null,
                };
                const key = JSON.stringify(entry);
                if (evidenceKeys.has(key)) return [];
                evidenceKeys.add(key);
                return [entry];
              });
              return [
                {
                  targetHandle: component.root.targetHandle,
                  name:
                    component.root.source === "prior_corpus"
                      ? (component.root as { name?: string }).name ??
                        component.members[0]!.designation
                      : anchorMember?.designation ??
                        component.members[0]!.designation,
                  currentKind,
                  designations: [
                    ...new Set(
                      component.members.map(
                        (member) => member.designation,
                      ),
                    ),
                  ],
                  evidence,
                },
              ];
            });
            if (refinableRoots.length > 0) {
              const refinableHandles = refinableRoots.map(
                (root) => root.targetHandle,
              ) as [string, ...string[]];
              const kindRefinementResponseSchema = z.object({
                refinements: z
                  .array(
                    z.object({
                      targetHandle: z.enum(refinableHandles),
                      kind: z.enum(entityKindValues),
                    }),
                  )
                  .max(refinableRoots.length)
                  .default([]),
              });
              let rawKindRefinements: Array<{
                targetHandle: string;
                kind: string;
              }> = [];
              let kindRefinementFailure: string | null = null;
              try {
                const kindResponse = await structuredChat(
                  input.config,
                  kindRefinementResponseSchema,
                  [
                    {
                      role: "system",
                      content: kindRefinementSystemPrompt,
                    },
                    {
                      role: "user",
                      content: JSON.stringify({
                        chapter: input.chapter,
                        objects: refinableRoots,
                      }),
                    },
                  ],
                  { operation: "identity_kind_refinement" },
                );
                rawKindRefinements = kindResponse.refinements;
              } catch (error) {
                kindRefinementFailure =
                  error instanceof Error
                    ? error.message
                    : String(error);
              }
              const refinedRoots = new Set<string>();
              const acceptedRefinements: Array<{
                targetHandle: string;
                kind: string;
              }> = [];
              const droppedRefinements: Array<{
                targetHandle: string;
                kind: string;
                reason: string;
              }> = [];
              for (const refinement of rawKindRefinements) {
                if (!kindRefinementSpecific(refinement.kind)) {
                  droppedRefinements.push({
                    ...refinement,
                    reason: "kind_not_specific",
                  });
                  continue;
                }
                if (refinedRoots.has(refinement.targetHandle)) {
                  droppedRefinements.push({
                    ...refinement,
                    reason: "duplicate_root",
                  });
                  continue;
                }
                refinedRoots.add(refinement.targetHandle);
                acceptedRefinements.push(refinement);
              }
              toolTrace.push({
                toolName: "post_accept_kind_refinement",
                arguments: {
                  offeredRoots: refinableRoots.map((root) => ({
                    targetHandle: root.targetHandle,
                    name: root.name,
                    currentKind: root.currentKind,
                  })),
                },
                result: {
                  status: kindRefinementFailure
                    ? "refinement_call_failed"
                    : "ok",
                  failure: kindRefinementFailure,
                  refinements: rawKindRefinements,
                  acceptedRefinements,
                  droppedRefinements,
                },
              });
            }
            return { review, toolTrace };`,
    "post-accept refinement call",
  );
  writeFileSync(`${WORKDIR}/identity-review.post-accept.ts`, postAccept);

  // ---- Candidate A v2: forced per-root adjudication, reasoning off ----
  // v1 evidence (ch21 run1): the loop completed and the offer set was
  // mechanically perfect, but the optional-array response yielded [] after a
  // schema-invalid attempt and a budget-exhausted attempt. Both failures are
  // documented structural classes with validated fixes elsewhere in this
  // repo: think:"low" makes gemma emit runaway reasoning that exhausts
  // numPredict (claim-grounding gate ships think:false), and recall-shy
  // empty arrays are cured by forced per-item adjudication (extract.ts
  // gapResolution: "exactly one per listed gap"). v2 applies exactly those
  // two validated patterns to the same channel: the response must contain
  // exactly one adjudication per offered root, "unknown" meaning leave it.
  let postAcceptV2 = replaceOnce(
    postAccept,
    `                refinements: z
                  .array(
                    z.object({
                      targetHandle: z.enum(refinableHandles),
                      kind: z.enum(entityKindValues),
                    }),
                  )
                  .max(refinableRoots.length)
                  .default([]),`,
    `                adjudications: z
                  .array(
                    z.object({
                      targetHandle: z.enum(refinableHandles),
                      kind: z.enum(entityKindValues),
                    }),
                  )
                  .length(refinableRoots.length),`,
    "response schema (post-accept-v2)",
  );
  postAcceptV2 = replaceOnce(
    postAcceptV2,
    `                  { operation: "identity_kind_refinement" },`,
    `                  {
                    operation: "identity_kind_refinement",
                    think: false,
                    numPredict: 2048,
                  },`,
    "call options (post-accept-v2)",
  );
  postAcceptV2 = replaceOnce(
    postAcceptV2,
    "rawKindRefinements = kindResponse.refinements;",
    "rawKindRefinements = kindResponse.adjudications;",
    "response field (post-accept-v2)",
  );
  postAcceptV2 = replaceOnce(
    postAcceptV2,
    `  "When the evidence does not explicitly establish a category, omit the object or return kind \\"unknown\\" for it.",`,
    `  "When the evidence does not explicitly establish a category, return kind \\"unknown\\" for that object.",`,
    "prompt omit sentence (post-accept-v2)",
  );
  postAcceptV2 = replaceOnce(
    postAcceptV2,
    `  "Refinements never change the partition, designations, or evidence. Return {\\"refinements\\":[]} when nothing is explicitly established.",`,
    `  "Refinements never change the partition, designations, or evidence. Return exactly one adjudication for every listed object, in the order given, each with its targetHandle and either the explicitly established category or \\"unknown\\".",`,
    "prompt final sentence (post-accept-v2)",
  );
  writeFileSync(
    `${WORKDIR}/identity-review.post-accept-v2.ts`,
    postAcceptV2,
  );

  // ---- Candidate B: accept-args ----
  const ACCEPT_DECLARED_SCHEMA = `
  const acceptArgumentsSchema = z.object({
    kindRefinements: z
      .array(
        z.object({
          targetHandle: referentHandleSchema,
          kind: z.enum(entityKindValues),
        }),
      )
      .max(items.length)
      .default([]),
  });
  const decorateComponentsWithRootKind = <
    Component extends {
      root: { source: string; targetHandle: string };
      members: Array<{ objectKind: string }>;
    },
  >(
    components: Component[],
  ) => {
    const priorKinds = priorRootKindByHandle();
    return components.map((component) => ({
      ...component,
      root: {
        ...component.root,
        kind: effectiveRootKind(component, priorKinds),
      },
    }));
  };`;
  let acceptArgs = replaceOnce(
    source,
    CONTRACTS_IMPORT_ANCHOR,
    CONTRACTS_IMPORT_KIND,
    "contracts import (accept-args)",
  );
  acceptArgs = replaceOnce(
    acceptArgs,
    EMPTY_SCHEMA_ANCHOR,
    SHARED_HELPERS + ACCEPT_DECLARED_SCHEMA,
    "helpers (accept-args)",
  );
  acceptArgs = replaceOnce(
    acceptArgs,
    `3. If the working partition is already correct, call
   accept_identity_partition({}) by itself on the next turn. Do not resubmit
   unchanged components.`,
    `3. If the working partition is already correct, call
   accept_identity_partition by itself on the next turn. Do not resubmit
   unchanged components. Each projected component root also shows the kind
   currently recorded for its object. When that shown root kind is unknown
   or other and the inspected chapter source explicitly establishes the
   object's category, include one kindRefinements entry {targetHandle,
   kind} on that accept call, using one member referent handle from that
   component; the controller applies accepted refinements without changing
   the partition and echoes them in the result. Never list an object whose
   shown root kind is already specific, and never infer a kind the source
   does not explicitly establish; a name recited in a ritual does not by
   itself establish a deity, mythical figure, authority, or object of
   worship. A nation, kingdom, empire, or republic is a place; a Beyonder
   pathway or a Sequence persona such as Spectator or Sailor is a sequence
   or the bearer's identity, never a potion; a language or tongue is a
   language. Otherwise pass an empty kindRefinements list.`,
    "workflow step 3 (accept-args)",
  );
  {
    const count =
      acceptArgs.split("accept_identity_partition({})").length - 1;
    if (count !== 6) {
      throw new Error(
        `accept-args: expected 6 remaining accept({}) anchors, found ${count}`,
      );
    }
    acceptArgs = acceptArgs.replaceAll(
      "accept_identity_partition({})",
      "accept_identity_partition",
    );
  }
  acceptArgs = replaceOnce(
    acceptArgs,
    `        name: "accept_identity_partition",
        description:
          "Accept the current controller-owned partition after reviewing the latest draft or revision result. Call with {} by itself on a later assistant turn.",
        parameters: jsonSchemaParameters(
          emptyArgumentsSchema,
        ),`,
    `        name: "accept_identity_partition",
        description:
          "Accept the current controller-owned partition after reviewing the latest draft or revision result. Call it by itself on a later assistant turn. When the inspected source explicitly establishes the category of an object whose projected root kind is unknown or other, include one kindRefinements entry {targetHandle, kind} per such object using one member referent handle from its group; otherwise pass kindRefinements: [].",
        parameters: jsonSchemaParameters(
          acceptArgumentsSchema,
        ),`,
    "accept tool declaration (accept-args)",
  );
  acceptArgs = replaceOnce(
    acceptArgs,
    `                        componentCount: components.length,
                        components,`,
    `                        componentCount: components.length,
                        components:
                          decorateComponentsWithRootKind(
                            components,
                          ),`,
    "draft projection root kind (accept-args)",
  );
  acceptArgs = replaceOnce(
    acceptArgs,
    `                          changedComponents,
                          unchangedComponentCount:`,
    `                          changedComponents:
                            decorateComponentsWithRootKind(
                              changedComponents,
                            ),
                          unchangedComponentCount:`,
    "revision projection root kind (accept-args)",
  );
  acceptArgs = replaceOnce(
    acceptArgs,
    `                      acceptedRevision =
                        partitionRevision;
                      const componentCount =
                        assignmentPartitionComponents(
                          items,
                          workingDecisions,
                          priorObjectReviewHandle,
                          reviewedDesignationKinds,
                        ).length;
                      result = {
                        status: "partition_accepted",
                        referentCount: items.length,
                        componentCount,
                        nextRequiredAction:
                          "Return only {\\"status\\":\\"complete\\"}.",
                      };`,
    `                      acceptedRevision =
                        partitionRevision;
                      // Candidate B: tolerant mechanical guard over the
                      // kindRefinements accept argument. Acceptance is never
                      // blocked by a malformed refinement; refinements apply
                      // monotone (unknown/other root -> specific only), one
                      // per root, and are echoed so the model cannot loop.
                      const priorKinds = priorRootKindByHandle();
                      const components =
                        assignmentPartitionComponents(
                          items,
                          workingDecisions,
                          priorObjectReviewHandle,
                          reviewedDesignationKinds,
                        );
                      const componentByMemberHandle = new Map<
                        string,
                        (typeof components)[number]
                      >();
                      for (const component of components) {
                        if (
                          component.root.source !== "new" &&
                          component.root.source !== "prior_corpus"
                        ) {
                          continue;
                        }
                        for (const member of component.members) {
                          componentByMemberHandle.set(
                            member.referentHandle,
                            component,
                          );
                        }
                      }
                      const argumentRecord =
                        rawArguments && typeof rawArguments === "object"
                          ? (rawArguments as Record<string, unknown>)
                          : {};
                      const rawRefinements = Array.isArray(
                        argumentRecord.kindRefinements,
                      )
                        ? (argumentRecord.kindRefinements as unknown[])
                        : [];
                      const refinedRoots = new Set<string>();
                      const acceptedKindRefinements: Array<{
                        targetHandle: string;
                        rootHandle: string;
                        kind: string;
                      }> = [];
                      const droppedKindRefinements: Array<{
                        targetHandle: string | null;
                        kind: string | null;
                        reason: string;
                      }> = [];
                      for (const entry of rawRefinements) {
                        const entryRecord =
                          entry && typeof entry === "object"
                            ? (entry as Record<string, unknown>)
                            : {};
                        const targetHandle =
                          typeof entryRecord.targetHandle === "string"
                            ? entryRecord.targetHandle
                            : null;
                        const kind =
                          typeof entryRecord.kind === "string" &&
                          (entityKindValues as readonly string[]).includes(
                            entryRecord.kind,
                          )
                            ? entryRecord.kind
                            : null;
                        if (!targetHandle || !kind) {
                          droppedKindRefinements.push({
                            targetHandle,
                            kind,
                            reason: "malformed_entry",
                          });
                          continue;
                        }
                        if (!kindRefinementSpecific(kind)) {
                          droppedKindRefinements.push({
                            targetHandle,
                            kind,
                            reason: "kind_not_specific",
                          });
                          continue;
                        }
                        const component =
                          componentByMemberHandle.get(targetHandle);
                        if (!component) {
                          droppedKindRefinements.push({
                            targetHandle,
                            kind,
                            reason: "unknown_target_handle",
                          });
                          continue;
                        }
                        if (
                          kindRefinementSpecific(
                            effectiveRootKind(component, priorKinds),
                          )
                        ) {
                          droppedKindRefinements.push({
                            targetHandle,
                            kind,
                            reason: "root_kind_already_specific",
                          });
                          continue;
                        }
                        const rootKey =
                          component.root.source +
                          ":" +
                          component.root.targetHandle;
                        if (refinedRoots.has(rootKey)) {
                          droppedKindRefinements.push({
                            targetHandle,
                            kind,
                            reason: "duplicate_root",
                          });
                          continue;
                        }
                        refinedRoots.add(rootKey);
                        acceptedKindRefinements.push({
                          targetHandle,
                          rootHandle: component.root.targetHandle,
                          kind,
                        });
                      }
                      result = {
                        status: "partition_accepted",
                        referentCount: items.length,
                        componentCount: components.length,
                        acceptedKindRefinements,
                        droppedKindRefinements,
                        nextRequiredAction:
                          "Return only {\\"status\\":\\"complete\\"}.",
                      };`,
    "accept success branch (accept-args)",
  );
  writeFileSync(`${WORKDIR}/identity-review.accept-args.ts`, acceptArgs);

  console.log(`wrote ${baselinePath}`);
  console.log(`wrote ${extendedPath}`);
  console.log(`wrote ${correctPath}`);
  console.log(`wrote ${WORKDIR}/identity-review.schema-only.ts`);
  console.log(`wrote ${WORKDIR}/identity-review.extended-v2.ts`);
  console.log(`wrote ${WORKDIR}/identity-review.extended-v2-correct.ts`);
  console.log(`wrote ${WORKDIR}/identity-review.post-accept.ts`);
  console.log(`wrote ${WORKDIR}/identity-review.post-accept-v2.ts`);
  console.log(`wrote ${WORKDIR}/identity-review.accept-args.ts`);
}

// ---------------------------------------------------------------------------
// run: one live replay run in this process
// ---------------------------------------------------------------------------
function partitionSignature(fixture, decisions) {
  // Entity-level canonical partition: every referent chains to a root that is
  // either a persistent prior entity id, a NEW anchor (identified by its
  // member set), or unresolved.
  const decisionByHandle = new Map(
    decisions.map((d) => [d.referentHandle, d]),
  );
  const referentByHandle = new Map(
    fixture.referents.map((r) => [r.handle, r]),
  );
  const rootOf = (handle, seen = new Set()) => {
    if (seen.has(handle)) return `cycle`;
    seen.add(handle);
    const decision = decisionByHandle.get(handle);
    if (!decision) return "missing";
    if (decision.decision === "unresolved") return `unresolved:${handle}`;
    if (decision.decision === "new") return `new:${handle}`;
    const target = decision.targetHandle;
    if (target && target.startsWith("p")) {
      const referent = referentByHandle.get(handle);
      const index = Number(target.slice(1));
      const card = referent.priorCandidates[index];
      const entityId = referent.entityIdByHandle[card?.candidateHandle];
      return `prior:${entityId ?? "unknown-" + target}`;
    }
    return rootOf(target, seen);
  };
  const groups = new Map();
  for (const referent of fixture.referents) {
    const root = rootOf(referent.handle);
    const members = groups.get(root) ?? [];
    members.push(referent.handle);
    groups.set(root, members);
  }
  return [...groups.entries()]
    .map(([root, members]) => {
      const label = root.startsWith("new:")
        ? `new[${members.sort().join(",")}]`
        : `${root}[${members.sort().join(",")}]`;
      return label;
    })
    .sort()
    .join(" | ");
}

async function run(chapter, arm, runIndex) {
  const fixture = loadCases().chapters[chapter];
  if (!fixture) throw new Error(`no fixture for chapter ${chapter}; snapshot first`);
  const modulePath = `${WORKDIR}/identity-review.${arm}.ts`;
  if (!existsSync(modulePath)) throw new Error(`run patch first: ${modulePath}`);
  const cacheDir = `${WORKDIR}/cache/ch${chapter}-${arm}-run${runIndex}/`;
  mkdirSync(cacheDir, { recursive: true });
  process.env.REPLAY_CACHE_DIR = pathToFileURL(cacheDir).href;
  const { reviewChapterAssignments } = await import(
    pathToFileURL(modulePath).href
  );
  const { assignments, priorReferenceOffset } = buildAssignments(fixture);
  const log = { chapter, inspectPriorCalls: [] };
  const historian = buildHistorianStub(fixture, log);
  const startedAt = Date.now();
  let result;
  let failure = null;
  try {
    result = await reviewChapterAssignments({
      config: OLLAMA_CONFIG,
      historian,
      chapter,
      blocks: fixture.blocks,
      assignments,
      priorReferenceOffset,
    });
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  const durationMs = Date.now() - startedAt;
  const record = {
    chapter,
    arm,
    runIndex,
    startedAt: new Date(startedAt).toISOString(),
    durationMs,
    failure,
    completed: Boolean(result) && result.toolTrace.length > 0,
    degradedToDraft: Boolean(result) && result.toolTrace.length === 0,
    toolSequence: result ? result.toolTrace.map((t) => t.toolName) : [],
    inspectPriorCalls: log.inspectPriorCalls,
    reviseCalls: result
      ? result.toolTrace
          .filter((t) => t.toolName === "revise_identity_components")
          .map((t) => ({ arguments: t.arguments, status: t.result?.status }))
      : [],
    decisions: result ? result.review.decisions : null,
    partition: result
      ? partitionSignature(fixture, result.review.decisions)
      : null,
    recordedPartition: partitionSignature(
      fixture,
      fixture.recordedDecisions,
    ),
  };
  record.partitionMatchesRecorded =
    record.partition !== null &&
    record.partition === record.recordedPartition;
  // kind fields supplied by the model, per revise call and group
  record.suppliedKinds = [];
  for (const call of record.reviseCalls) {
    let args = call.arguments;
    if (typeof args === "string") {
      try {
        args = JSON.parse(args);
      } catch {
        continue;
      }
    }
    for (const collection of ["newObjects", "priorObjects"]) {
      for (const group of args?.[collection] ?? []) {
        if (group && typeof group === "object" && "kind" in group) {
          record.suppliedKinds.push({
            collection,
            anchor: group.anchorReferentHandle,
            priorTargetHandle: group.priorTargetHandle ?? null,
            members: (group.members ?? []).map((m) => m?.referentHandle),
            kind: group.kind,
            status: call.status,
          });
        }
      }
    }
  }
  // successor-channel refinement capture (post-accept + accept-args arms)
  record.refinementEvents = [];
  for (const entry of result ? result.toolTrace : []) {
    if (entry.toolName === "post_accept_kind_refinement") {
      const res = entry.result ?? {};
      record.refinementEvents.push({
        channel: "post_accept",
        offered: entry.arguments?.offeredRoots ?? [],
        raw: res.refinements ?? [],
        accepted: res.acceptedRefinements ?? [],
        dropped: res.droppedRefinements ?? [],
        failure: res.failure ?? null,
      });
    } else if (entry.toolName === "accept_identity_partition") {
      const res = entry.result ?? {};
      if (
        res.status === "partition_accepted" &&
        (res.acceptedKindRefinements || res.droppedKindRefinements)
      ) {
        record.refinementEvents.push({
          channel: "accept_args",
          arguments: entry.arguments ?? null,
          accepted: res.acceptedKindRefinements ?? [],
          dropped: res.droppedKindRefinements ?? [],
          failure: null,
        });
      }
    }
  }
  const resultsDir = `${WORKDIR}/results`;
  mkdirSync(resultsDir, { recursive: true });
  const file = `${resultsDir}/ch${chapter}-${arm}-run${runIndex}.json`;
  writeFileSync(file, JSON.stringify(record, null, 1));
  console.log(
    JSON.stringify({
      stage: "replay_run_complete",
      chapter,
      arm,
      runIndex,
      completed: record.completed,
      degradedToDraft: record.degradedToDraft,
      failure,
      durationMs,
      toolSequence: record.toolSequence,
      partitionMatchesRecorded: record.partitionMatchesRecorded,
      suppliedKinds: record.suppliedKinds,
      refinementEvents: record.refinementEvents,
      inspectPriorCallCount: log.inspectPriorCalls.length,
      resultFile: file,
    }),
  );
}

// ---------------------------------------------------------------------------
// report: aggregate results table
// ---------------------------------------------------------------------------
function report() {
  const resultsDir = `${WORKDIR}/results`;
  if (!existsSync(resultsDir)) {
    console.log("no results yet");
    return;
  }
  const rows = readdirSync(resultsDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(`${resultsDir}/${f}`, "utf8")))
    .sort(
      (a, b) =>
        a.chapter - b.chapter ||
        a.arm.localeCompare(b.arm) ||
        a.runIndex - b.runIndex,
    );
  for (const r of rows) {
    console.log(
      [
        `ch${r.chapter}`,
        r.arm,
        `run${r.runIndex}`,
        r.completed ? "completed" : r.degradedToDraft ? "DEGRADED" : `FAILED:${r.failure}`,
        `${Math.round(r.durationMs / 1000)}s`,
        `turns=${r.toolSequence.length}`,
        `partition=${r.partitionMatchesRecorded ? "match" : "DIFF"}`,
        `kinds=${JSON.stringify(
          r.suppliedKinds.map((k) => `${k.anchor}:${k.kind}:${k.status}`),
        )}`,
        `refined=${JSON.stringify(
          (r.refinementEvents ?? []).flatMap((event) =>
            event.accepted.map(
              (a) => `${a.targetHandle}->${a.kind}`,
            ),
          ),
        )}`,
        (r.refinementEvents ?? []).some((event) => event.failure)
          ? "REFINE_CALL_FAILED"
          : "",
      ].join("  "),
    );
  }
}

if (command === "snapshot") {
  await snapshot(process.argv.slice(3).map(Number));
} else if (command === "verify") {
  const ok = await verify(Number(process.argv[3]));
  process.exit(ok ? 0 : 1);
} else if (command === "patch") {
  patchModules();
} else if (command === "run") {
  await run(Number(process.argv[3]), process.argv[4], Number(process.argv[5]));
  process.exit(0);
} else if (command === "report") {
  report();
} else {
  console.log("usage: snapshot <chapters...> | verify <ch> | patch | run <ch> <arm> <n> | report");
}
