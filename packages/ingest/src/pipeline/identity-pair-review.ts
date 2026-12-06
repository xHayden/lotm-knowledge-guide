/**
 * The pair routers after naming (batched windows only): heading collisions
 * (IDENTITY_HEADING_COLLISION_REVIEW) and meaning references
 * (IDENTITY_MEANING_REFERENCE_REVIEW). Each selects pairs mechanically from the
 * same window state and asks the window model one request per chapter; the
 * verdicts are applied in that order, and the window assembly re-assembles the
 * partition only when a same verdict joined something. With both flags off
 * nothing runs.
 */
import { z } from "zod";
import { auditOperation } from "@lotm/llm/audit";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { cachedJsonArtifact } from "../lib/cache";
import { sha256 } from "../lib/hash";
import type { BatchedDecision, FrozenChapter } from "./identity-batched-core";
import {
  assembleBatchedReview,
  buildBatchedChapterInput,
  identityBatchedWindowsModel,
  toReviewHandles,
  windowChatConfig,
} from "./identity-batched-windows";
import {
  applyHeadingCollisionVerdicts,
  buildHeadingCollisionMessages,
  collisionPairId,
  HEADING_COLLISION_PROMPT_VERSION,
  headingCollisionOutputSchema,
  headingCollisionRowPrefix,
  headingCollisionRowRationale,
  headingCollisionView,
  identityHeadingCollisionReviewEnabled,
  selectHeadingCollisions,
  type CollisionVerdict,
  type HeadingCollision,
  type PairView,
} from "./identity-heading-collision";
import {
  identityMeaningReferenceReviewEnabled,
  MEANING_REFERENCE_PROMPT_VERSION,
  meaningReferenceRowPrefix,
  meaningReferenceRowRationale,
  meaningReferenceView,
  priorNames,
  selectMeaningReferences,
  type ReferenceTarget,
} from "./identity-meaning-reference";
import type { assignmentPartitionComponents, ChapterAssignmentReviewItem } from "./identity-review";
import type { ReviewedObjectNaming } from "./identity-review-naming";
import { chatModelIdentity, structuredChat, structuredOutputProtocolVersion } from "./ollama";

type Component = ReturnType<typeof assignmentPartitionComponents>[number];
type TraceEntry = { toolName: string; arguments: unknown; result: unknown };

export function identityPairReviewEnabled(config: IngestionConfig) {
  return identityHeadingCollisionReviewEnabled(config) || identityMeaningReferenceReviewEnabled(config);
}

type Router = {
  operation: string;
  promptVersion: string;
  directory: URL;
  view: PairView;
  rowPrefix: string;
  rationale: string;
};
const headingCollisionRouter: Router = {
  operation: "identity_heading_collision",
  promptVersion: HEADING_COLLISION_PROMPT_VERSION,
  directory: new URL("../../../../.data/identity-heading-collision-cache/", import.meta.url),
  view: headingCollisionView,
  rowPrefix: headingCollisionRowPrefix,
  rationale: headingCollisionRowRationale,
};
const meaningReferenceRouter: Router = {
  operation: "identity_meaning_reference",
  promptVersion: MEANING_REFERENCE_PROMPT_VERSION,
  directory: new URL("../../../../.data/identity-meaning-reference-cache/", import.meta.url),
  view: meaningReferenceView,
  rowPrefix: meaningReferenceRowPrefix,
  rationale: meaningReferenceRowRationale,
};

/** One router's request for a chapter's pairs, cached by its exact messages. */
async function askPairs(config: IngestionConfig, model: string, router: Router, chapter: FrozenChapter,
  decisions: readonly BatchedDecision[], pairs: readonly HeadingCollision[]) {
  const messages = buildHeadingCollisionMessages(chapter, decisions, pairs, router.view);
  const schema = headingCollisionOutputSchema(pairs);
  const { operation } = router;
  const verdicts = await cachedJsonArtifact({
    directory: router.directory,
    key: { operation, promptVersion: router.promptVersion, model,
      chat: chatModelIdentity(config).cacheTag, structuredOutputProtocolVersion, messages, schema: z.toJSONSchema(schema) },
    schema,
    generate: () => auditOperation(operation, { collisions: pairs }, () => structuredChat(windowChatConfig(config, model), schema, messages, {
      operation, think: false, numPredict: 512 + 192 * pairs.length, maxRepairs: 1,
    })),
  });
  const shown = JSON.parse(messages[1]!.content).source.map((block: { b: string }) => block.b) as string[];
  return { verdicts: verdicts.value as Record<string, CollisionVerdict>, cacheHit: verdicts.cacheHit, requestSha256: sha256(JSON.stringify(messages)), shown };
}

/**
 * Production step after naming. Rebuilds the window input and the accepted
 * window decisions from the windows' own trace (the handle bijection must
 * match), asks each enabled router about its selected pairs, and re-assembles
 * the partition only when a same verdict joined something. Returns null
 * `assembled` otherwise, so the windows' result is used unchanged.
 */
export async function reviewIdentityPairs(input: {
  config: IngestionConfig;
  chapter: number;
  blocks: readonly SourceBlock[];
  items: readonly ChapterAssignmentReviewItem[];
  toolTrace: readonly TraceEntry[];
  components: readonly Component[];
  naming: readonly ReviewedObjectNaming[];
}) {
  const binding = buildBatchedChapterInput(input);
  const handles = input.toolTrace.find((t) => t.toolName === "identity_batched_handles")?.result as
    { referents: Record<string, string>; priors: Record<string, string> } | undefined;
  if (!handles) throw new Error("IDENTITY_HEADING_COLLISION_WINDOW_TRACE_MISSING");
  const sameMap = (a: Record<string, string>, b: Map<string, string>) =>
    Object.keys(a).length === b.size && [...b].every(([k, v]) => a[k] === v);
  if (!sameMap(handles.referents, new Map([...binding.itemByReferent].map(([r, item]) => [r, item.handle]))) ||
    !sameMap(handles.priors, binding.reviewPriorByWindowPrior)) throw new Error("IDENTITY_HEADING_COLLISION_HANDLES_CHANGED");
  const decisions: BatchedDecision[] = input.toolTrace.filter((t) => t.toolName === "identity_batched_window")
    .flatMap((t) => (t.result as { output: { decisions: BatchedDecision[] } }).output.decisions);
  if (decisions.length !== binding.chapter.referents.length || new Set(decisions.map((d) => d.r)).size !== decisions.length)
    throw new Error("IDENTITY_HEADING_COLLISION_DECISIONS_INCOMPLETE");
  const windowOfItem = new Map([...binding.itemByReferent].map(([r, item]) => [item.handle, r]));
  const windowOfPrior = new Map([...binding.reviewPriorByWindowPrior].map(([w, review]) => [review, w]));
  const priors = new Map(binding.chapter.priors.map((prior) => [prior.p, prior]));
  const referentText = new Map(binding.chapter.referents.map((referent) => [referent.r, referent.text]));
  const named: ReferenceTarget[] = input.components
    .filter((c) => c.root.source === "new" || c.root.source === "prior_corpus")
    .map((c) => {
      const naming = input.naming.find((n) => n.rootHandle === c.root.targetHandle);
      if (!naming) throw new Error("IDENTITY_HEADING_COLLISION_NAMING_MISSING");
      const prior = c.root.source === "prior_corpus" ? windowOfPrior.get(c.root.targetHandle) ?? null : null;
      if (c.root.source === "prior_corpus" && !prior) throw new Error("IDENTITY_HEADING_COLLISION_PRIOR_UNMAPPED");
      const heading = naming.primary?.text ?? ("name" in c.root ? c.root.name : "") ?? "";
      const members = c.members.map((m) => windowOfItem.get(m.referentHandle)!);
      // The names a reader sees: a name heading, the prior card's names and
      // every member wording naming admitted as reusable.
      const names = [...new Set([
        ...(naming.primary?.kind === "name" ? [naming.primary.text] : []),
        ...(prior && priors.has(prior) ? priorNames(priors.get(prior)!) : []),
        ...c.members.filter((m) => naming.admissions[m.referentHandle] === "reusable")
          .map((m) => referentText.get(windowOfItem.get(m.referentHandle)!) ?? ""),
      ])].filter(Boolean);
      return { members, prior, heading, names };
    });
  const model = identityBatchedWindowsModel(input.config);
  const headingCollisions = identityHeadingCollisionReviewEnabled(input.config);
  const meaningReferences = identityMeaningReferenceReviewEnabled(input.config);
  const { collisions, distinguished } = headingCollisions
    ? selectHeadingCollisions(binding.chapter, decisions, named) : { collisions: [], distinguished: [] };
  const skip = new Set([...collisions, ...distinguished].map((c) => collisionPairId(c.a, c.b)));
  const references = meaningReferences
    ? selectMeaningReferences(binding.chapter, decisions, named, skip) : { pairs: [], capped: [] };

  let current = decisions;
  let cacheHit = true;
  const trace: TraceEntry[] = [];
  const added: Array<{ r: string; h: string; rationale: string; shown: string[] }> = [];
  const routed: Array<{ router: Router; pairs: readonly HeadingCollision[]; listed: Record<string, unknown> }> = [];
  if (headingCollisions) routed.push({ router: headingCollisionRouter, pairs: collisions, listed: { collisions, distinguished } });
  if (meaningReferences) routed.push({ router: meaningReferenceRouter, pairs: references.pairs, listed: { pairs: references.pairs, capped: references.capped } });
  for (const { router, pairs, listed } of routed) {
    const { operation, promptVersion } = router;
    if (!pairs.length) {
      if (Object.values(listed).some((list) => Array.isArray(list) && list.length))
        trace.push({ toolName: operation, arguments: { promptVersion, model, ...listed }, result: null });
      continue;
    }
    const asked = await askPairs(input.config, model, router, binding.chapter, current, pairs);
    cacheHit &&= asked.cacheHit;
    const applied = applyHeadingCollisionVerdicts(binding.chapter, current, pairs, asked.verdicts, router.rowPrefix);
    current = applied.decisions;
    added.push(...applied.added.map((row) => ({ ...row, rationale: router.rationale, shown: asked.shown })));
    trace.push({
      toolName: operation,
      arguments: { promptVersion, model, ...listed, requestSha256: asked.requestSha256 },
      result: { output: asked.verdicts, joined: applied.joined, conflicts: applied.conflicts, added: applied.added },
    });
    process.stdout.write(`${JSON.stringify({ stage: operation, chapter: input.chapter, pairs: pairs.length,
      ...(router === headingCollisionRouter ? { distinguished: distinguished.length } : { capped: references.capped.length }),
      joined: applied.joined.length, conflicts: applied.conflicts.length, cacheHit: asked.cacheHit })}\n`);
  }
  if (!added.length) return { assembled: null, cacheHit, trace };
  const review = (h: string) => (h.startsWith("r") ? binding.itemByReferent.get(h)?.handle : binding.reviewPriorByWindowPrior.get(h)) ?? h;
  const addedRows = new Map(added.map(({ r, h, rationale, shown }) => [`${review(r)}|${review(h)}`, { rationale, shown }]));
  const assembled = assembleBatchedReview({
    items: input.items, blocks: input.blocks, decisions: current.map((d) => toReviewHandles(d, binding)),
  });
  return {
    cacheHit,
    trace,
    assembled: {
      decisions: assembled.decisions,
      acceptedComparisons: assembled.acceptedComparisons.map((record) => ({
        ...record,
        comparisons: record.comparisons.map((row) => {
          const routed = addedRows.get(`${record.referentHandle}|${row.candidateHandle}`);
          return routed
            ? { ...row, rationale: routed.rationale, shownCompleteCurrentSourceBlockIds: routed.shown, inspectedCompleteCurrentSourceBlockIds: [] }
            : row;
        }),
      })),
    },
  };
}
