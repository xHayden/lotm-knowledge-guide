/**
 * IDENTITY_HEADING_COLLISION_REVIEW (default on in the batched windows arm
 * with COMPONENT_KIND_REVIEW=0; "0" restores the former partition). After naming, the reader would show two pages with one
 * heading when two entities of a chapter received equal headings, or a new
 * entity received the name of a prior it retrieved. Measured on run e (Chs
 * 2-7): 15 such pairs, nearly all one entity the window had split by writing
 * no comparison row (an "elder brother" whose own meaning said "Benson").
 *
 * Determinism boundary: exact equality of headings only SELECTS a pair. The
 * window model, the identity owner, decides each pair from the source, its own
 * earlier meanings and the prior's card; only its same verdict adds a same
 * row (identity-pair-judgment.ts), and the partition is re-assembled by the
 * window assembly unchanged. A pair the windows already marked different is
 * not asked again.
 *
 * This module also runs the pair step after naming: the heading-collision
 * review, then, with IDENTITY_MEANING_REFERENCE_REVIEW, the meaning-reference
 * review on the entities it left (identity-meaning-reference.ts).
 */
import { z } from "zod";
import { auditOperation } from "@lotm/llm/audit";
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { cachedJsonArtifact } from "../lib/cache";
import { sha256 } from "../lib/hash";
import { identityText, type BatchedDecision, type ChatTurn, type FrozenChapter } from "./identity-batched-core";
import {
  assembleBatchedReview,
  buildBatchedChapterInput,
  identityBatchedWindowsModel,
  toReviewHandles,
  windowChatConfig,
} from "./identity-batched-windows";
import {
  identityMeaningReferenceReviewEnabled,
  MEANING_REFERENCE_PROMPT_VERSION,
  meaningReferenceRowPrefix,
  meaningReferenceRowRationale,
  meaningReferenceView,
  mergeReferenceTargets,
  referenceNames,
  selectMeaningReferences,
  type ReferenceTarget,
} from "./identity-meaning-reference";
import {
  applyPairVerdicts,
  buildPairMessages,
  collisionPairId,
  pairChatOptions,
  pairOutputSchema,
  pairReviewPrompt,
  type CollisionSide,
  type CollisionVerdict,
  type HeadingCollision,
  type NamedComponent,
  type PairConstraint,
  type PairView,
} from "./identity-pair-judgment";
import type { assignmentPartitionComponents, ChapterAssignmentReviewItem } from "./identity-review";
import type { ReviewedObjectNaming } from "./identity-review-naming";
import { chatModelIdentity, structuredChat, structuredOutputProtocolVersion } from "./ollama";

export { collisionPairId, type CollisionSide, type CollisionVerdict, type HeadingCollision, type NamedComponent };

/**
 * v2: the pair is shown without the heading that selected it, and each side is
 * described before the verdict, like the window's m/hm before rel. v1 showed
 * the shared heading; on run e it joined a pair the windows had correctly
 * kept apart (a daughter's "Father" headed like the siblings' father).
 */
export const HEADING_COLLISION_PROMPT_VERSION = "identity-heading-collision-v2";
/** Marks the cmp rows this review adds; the window rows carry no prefix. */
export const headingCollisionRowPrefix = "Heading-collision review: ";
export const headingCollisionRowRationale =
  "Heading-collision review: same verdict on a pair selected by equal headings; the candidate meaning is the model's description of that side.";

/**
 * Default on where it can run: the component-kind review owns the partition
 * otherwise (config.ts rejects an explicit "1" beside it). Closed-loop run g
 * (Chs 1-8) measured 9 joins, none of two distinct entities, against run f.
 */
export function identityHeadingCollisionReviewEnabled(config: IngestionConfig) {
  return config.IDENTITY_HEADING_COLLISION_REVIEW !== "0" && config.COMPONENT_KIND_REVIEW === "0";
}

export const headingCollisionPrompt = pairReviewPrompt("the exact quote and the meaning m written when they were reviewed");
export const headingCollisionView: PairView = {
  prompt: headingCollisionPrompt, meanings: true, errorPrefix: "IDENTITY_HEADING_COLLISION",
};

/**
 * Pairs to ask about. A new component pairs with (1) each prior one of its
 * members retrieved whose name equals its heading, and (2) each later
 * component, new or continuing a prior, with the same heading. Equality is
 * identityText's normalization; nothing else selects.
 */
export function selectHeadingCollisions(
  chapter: FrozenChapter,
  decisions: readonly BatchedDecision[],
  components: readonly NamedComponent[],
) {
  const referents = new Map(chapter.referents.map((referent) => [referent.r, referent]));
  const order = new Map(chapter.referents.map((referent, index) => [referent.r, index]));
  const first = (members: readonly string[]) => Math.min(...members.map((r) => order.get(r) ?? Infinity));
  const sorted = [...components].sort((x, y) => first(x.members) - first(y.members));
  const continuing = new Map(sorted.filter((c) => c.prior).map((c) => [c.prior!, c]));
  const retrievedBy = (members: readonly string[]) => new Set(members.flatMap((r) =>
    [...(referents.get(r)?.candidates ?? []), ...(referents.get(r)?.exact ?? [])]));
  const differentRow = (a: CollisionSide, b: CollisionSide) => {
    const left = new Set([...a.members, ...(a.prior ? [a.prior] : [])]);
    const right = new Set([...b.members, ...(b.prior ? [b.prior] : [])]);
    return decisions.some((d) => d.cmp.some((row) => row.rel === "different" &&
      ((left.has(d.r) && right.has(row.h)) || (right.has(d.r) && left.has(row.h)))));
  };
  const collisions: HeadingCollision[] = [];
  const distinguished: Array<Omit<HeadingCollision, "key">> = [];
  const seen = new Set<string>();
  const add = (heading: string, a: CollisionSide, b: CollisionSide) => {
    const id = collisionPairId(a, b);
    if (seen.has(id)) return;
    seen.add(id);
    if (differentRow(a, b)) distinguished.push({ heading, a, b });
    else collisions.push({ key: `k${collisions.length + 1}`, heading, a, b });
  };
  for (const [index, component] of sorted.entries()) {
    if (component.prior) continue;
    const key = identityText(component.heading);
    if (!key) continue;
    const a: CollisionSide = { members: [...component.members], prior: null };
    const retrieved = retrievedBy(component.members);
    for (const prior of chapter.priors) {
      if (!retrieved.has(prior.p) || identityText(prior.name) !== key) continue;
      add(component.heading, a, { members: [...(continuing.get(prior.p)?.members ?? [])], prior: prior.p });
    }
    for (const other of sorted.slice(index + 1)) {
      if (identityText(other.heading) !== key) continue;
      add(component.heading, a, { members: [...other.members], prior: other.prior });
    }
    // An earlier component continuing a prior with this heading.
    for (const other of sorted.slice(0, index)) {
      if (other.prior && identityText(other.heading) === key)
        add(component.heading, a, { members: [...other.members], prior: other.prior });
    }
  }
  return { collisions, distinguished };
}

/** One request for every pair of a chapter: the pairs and the source around their occurrences. */
export const buildHeadingCollisionMessages = (
  chapter: FrozenChapter,
  decisions: readonly BatchedDecision[],
  collisions: readonly HeadingCollision[],
  view: PairView = headingCollisionView,
) => buildPairMessages(chapter, decisions, collisions, view);

export const headingCollisionOutputSchema = pairOutputSchema;

/** The heading-collision application of applyPairVerdicts (see there). */
export const applyHeadingCollisionVerdicts = (
  chapter: FrozenChapter,
  decisions: readonly BatchedDecision[],
  collisions: readonly HeadingCollision[],
  verdicts: Readonly<Record<string, CollisionVerdict>>,
  constraints: readonly PairConstraint[] = [],
) => applyPairVerdicts(chapter, decisions, collisions, verdicts,
  { rowPrefix: headingCollisionRowPrefix, errorPrefix: headingCollisionView.errorPrefix, constraints });

export type PairRouter = {
  operation: "identity_heading_collision" | "identity_meaning_reference";
  promptVersion: string;
  view: PairView;
  rowPrefix: string;
  rationale: string;
};
export const headingCollisionRouter: PairRouter = {
  operation: "identity_heading_collision", promptVersion: HEADING_COLLISION_PROMPT_VERSION,
  view: headingCollisionView, rowPrefix: headingCollisionRowPrefix, rationale: headingCollisionRowRationale,
};
export const meaningReferenceRouter: PairRouter = {
  operation: "identity_meaning_reference", promptVersion: MEANING_REFERENCE_PROMPT_VERSION,
  view: meaningReferenceView, rowPrefix: meaningReferenceRowPrefix, rationale: meaningReferenceRowRationale,
};

/** Asks the window model about one router's pairs of a chapter (one request). */
export type PairAsk = (router: PairRouter, pairs: readonly HeadingCollision[], messages: ChatTurn[]) =>
  Promise<{ verdicts: Record<string, CollisionVerdict>; cacheHit: boolean }>;

export type PairRound = {
  router: PairRouter;
  pairs: readonly HeadingCollision[];
  /** What the router selected, for its trace: collisions and distinguished, or pairs and capped. */
  listed: Record<string, unknown>;
  messages: ChatTurn[] | null;
  verdicts: Record<string, CollisionVerdict> | null;
  applied: ReturnType<typeof applyPairVerdicts> | null;
  cacheHit: boolean;
};

/**
 * The pair step on window handles, without transport: the heading-collision
 * review selects and asks first; its verdicts apply; then the meaning-reference
 * review selects on the entities that result (joined groups as one entity with
 * all their members and names), skipping pairs the first review asked or found
 * distinguished, and asks; its verdicts apply with the first review's
 * different verdicts as constraints. Production and the offline replay both
 * run this function.
 */
export async function routeIdentityPairs(input: {
  chapter: FrozenChapter;
  decisions: readonly BatchedDecision[];
  named: readonly ReferenceTarget[];
  headingCollisions: boolean;
  meaningReferences: boolean;
  ask: PairAsk;
}) {
  let current: BatchedDecision[] = [...input.decisions];
  let constraints: PairConstraint[] = [];
  const rounds: PairRound[] = [];
  const round = async (router: PairRouter, pairs: readonly HeadingCollision[], listed: Record<string, unknown>) => {
    if (!pairs.length) {
      rounds.push({ router, pairs, listed, messages: null, verdicts: null, applied: null, cacheHit: true });
      return;
    }
    const messages = buildPairMessages(input.chapter, current, pairs, router.view);
    const { verdicts, cacheHit } = await input.ask(router, pairs, messages);
    const applied = applyPairVerdicts(input.chapter, current, pairs, verdicts,
      { rowPrefix: router.rowPrefix, errorPrefix: router.view.errorPrefix, constraints });
    constraints = [...constraints, ...applied.different];
    current = applied.decisions;
    rounds.push({ router, pairs, listed, messages, verdicts, applied, cacheHit });
  };
  let asked: Array<{ a: CollisionSide; b: CollisionSide }> = [];
  if (input.headingCollisions) {
    const { collisions, distinguished } = selectHeadingCollisions(input.chapter, input.decisions, input.named);
    asked = [...collisions, ...distinguished];
    await round(headingCollisionRouter, collisions, { collisions, distinguished });
  }
  if (input.meaningReferences) {
    const targets = mergeReferenceTargets(input.chapter, current, input.named);
    const { pairs, capped } = selectMeaningReferences(input.chapter, current, targets, asked);
    await round(meaningReferenceRouter, pairs, { pairs, capped });
  }
  return { decisions: current, rounds };
}

type TraceEntry = { toolName: string; arguments: unknown; result: unknown };

/**
 * The pair step's tool-trace entries, the rows it added (with its router's
 * rationale and the source blocks the request showed), whether every request
 * was a cache hit, and one log line per asked router. The heading-collision
 * review traces a chapter only when it selected or distinguished something;
 * the meaning-reference review always traces, so its absence means it was off.
 */
export function summarizePairRounds(rounds: readonly PairRound[], model: string, chapter: number) {
  const trace: TraceEntry[] = [];
  const added: Array<{ r: string; h: string; rationale: string; shown: string[] }> = [];
  const log: Array<Record<string, unknown>> = [];
  let cacheHit = true;
  for (const { router, pairs, listed, messages, verdicts, applied, cacheHit: hit } of rounds) {
    const { operation, promptVersion } = router;
    if (!messages || !verdicts || !applied) {
      if (router === meaningReferenceRouter || Object.values(listed).some((list) => Array.isArray(list) && list.length))
        trace.push({ toolName: operation, arguments: { promptVersion, model, ...listed }, result: null });
      continue;
    }
    cacheHit &&= hit;
    const shown = JSON.parse(messages[1]!.content).source.map((block: { b: string }) => block.b) as string[];
    added.push(...applied.added.map((row) => ({ ...row, rationale: router.rationale, shown })));
    trace.push({
      toolName: operation,
      arguments: { promptVersion, model, ...listed, requestSha256: sha256(JSON.stringify(messages)) },
      result: { output: verdicts, joined: applied.joined, conflicts: applied.conflicts, reasons: applied.reasons, added: applied.added },
    });
    log.push({ stage: operation, chapter, pairs: pairs.length,
      ...(router === headingCollisionRouter
        ? { distinguished: (listed.distinguished as unknown[]).length }
        : { capped: (listed.capped as unknown[]).length }),
      joined: applied.joined.length, conflicts: applied.conflicts.length, cacheHit: hit });
  }
  return { trace, added, cacheHit, log };
}

const cacheDirectory: Record<PairRouter["operation"], URL> = {
  identity_heading_collision: new URL("../../../../.data/identity-heading-collision-cache/", import.meta.url),
  identity_meaning_reference: new URL("../../../../.data/identity-meaning-reference-cache/", import.meta.url),
};
type Component = ReturnType<typeof assignmentPartitionComponents>[number];

/**
 * Production step after naming. Rebuilds the window input and the accepted
 * window decisions from the windows' own trace (the handle bijection must
 * match), runs routeIdentityPairs with cached requests, and re-assembles the
 * partition only when a same verdict joined something. Returns null
 * `assembled` otherwise, so the windows' result is used unchanged.
 */
export async function reviewHeadingCollisions(input: {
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
      const reusable = c.members.filter((m) => naming.admissions[m.referentHandle] === "reusable")
        .map((m) => referentText.get(windowOfItem.get(m.referentHandle)!) ?? "");
      return { members, prior, heading, names: referenceNames(naming.primary, prior ? priors.get(prior) : null, reusable) };
    });
  const model = identityBatchedWindowsModel(input.config);
  const ask: PairAsk = async (router, pairs, messages) => {
    const schema = pairOutputSchema(pairs);
    const { operation } = router;
    const verdicts = await cachedJsonArtifact({
      directory: cacheDirectory[operation],
      key: { operation, promptVersion: router.promptVersion, model,
        chat: chatModelIdentity(input.config).cacheTag, structuredOutputProtocolVersion, messages, schema: z.toJSONSchema(schema) },
      schema,
      generate: () => auditOperation(operation, { collisions: pairs }, () =>
        structuredChat(windowChatConfig(input.config, model), schema, messages, pairChatOptions(operation, pairs.length))),
    });
    return { verdicts: verdicts.value as Record<string, CollisionVerdict>, cacheHit: verdicts.cacheHit };
  };
  const routed = await routeIdentityPairs({
    chapter: binding.chapter, decisions, named, ask,
    headingCollisions: true, meaningReferences: identityMeaningReferenceReviewEnabled(input.config),
  });
  const { trace, added, cacheHit, log } = summarizePairRounds(routed.rounds, model, input.chapter);
  for (const line of log) process.stdout.write(`${JSON.stringify(line)}\n`);
  if (!added.length) return { assembled: null, cacheHit, trace };
  const review = (h: string) => (h.startsWith("r") ? binding.itemByReferent.get(h)?.handle : binding.reviewPriorByWindowPrior.get(h)) ?? h;
  const addedRows = new Map(added.map(({ r, h, rationale, shown }) => [`${review(r)}|${review(h)}`, { rationale, shown }]));
  const assembled = assembleBatchedReview({
    items: input.items, blocks: input.blocks, decisions: routed.decisions.map((d) => toReviewHandles(d, binding)),
  });
  return {
    cacheHit,
    trace,
    assembled: {
      decisions: assembled.decisions,
      acceptedComparisons: assembled.acceptedComparisons.map((record) => ({
        ...record,
        comparisons: record.comparisons.map((row) => {
          const routedRow = addedRows.get(`${record.referentHandle}|${row.candidateHandle}`);
          return routedRow
            ? { ...row, rationale: routedRow.rationale, shownCompleteCurrentSourceBlockIds: routedRow.shown, inspectedCompleteCurrentSourceBlockIds: [] }
            : row;
        }),
      })),
    },
  };
}
