/**
 * IDENTITY_BATCHED_WINDOWS (default off): the identity owner decides a chapter
 * in windows of ~20 referents over one shared, cacheable chapter prefix,
 * instead of one tool-using conversation per referent. See
 * docs/identity-batched-windows-design-2026-12-02.md (v8) and the pipeline map.
 *
 * Determinism boundary: the model writes every meaning, comparison verdict and
 * new/unresolved choice. Code here only renders the review items it already
 * has, routes mechanical violations back to the model (identity-batched-core
 * windowIssues), groups the model's own same rows, and maps them onto the
 * existing decision and comparison-record contracts. Kind review, naming,
 * materialization and the persistent identity history run unchanged after it.
 */
import type { IngestionConfig } from "../config";
import type { SourceBlock } from "../epub/contracts";
import { sha256 } from "../lib/hash";
import {
  addCandidateCardExcerpt,
  BATCHED_INPUT_FORMAT,
  BATCHED_PROMPT_VERSION,
  batchedWindowOutputSchema,
  buildWindowMessages,
  chapterDistinctions,
  collapseRepeatedHistory,
  componentsOf,
  opaqueIdentifiersIn,
  planWindows,
  priorFromCandidateCard,
  sameOf,
  windowIssues,
  type BatchedDecision,
  type RequestArm,
  type BatchedWindowOutput,
  type FrozenChapter,
  type FrozenDistinction,
  type FrozenPrior,
} from "./identity-batched-core";
import type { AcceptedIdentityComparison, PriorDuplicateSignal } from "./identity-context";
import type { ChapterAssignmentDecision, ChapterAssignmentReviewItem } from "./identity-review";
import { structuredChat } from "./ollama";

export const batchedWindowSettings = {
  windowSize: 20,
  // Measured up to ~390 output tokens per referent (Chapter 8 of run e: four
  // identical 8,192-token budget stops on a 21-referent window), mostly
  // comparison rows; the ceiling is sized for a successful first attempt.
  numPredict: 16_384,
  numContext: 131_072,
  maxRepairs: 2,
  timeoutMs: 30 * 60_000,
} as const;

/** Fixed, code-authored labels: the window contract has no rationale field. */
export const batchedDecisionRationale =
  "Batched identity window: component assembled from the model's explicit same rows without interpreting prose.";
export const batchedRowRationale =
  "Batched identity window verdict; the window contract records meanings, not a separate rationale.";

/** True when the flag is on; an unsupported combination throws, never falls back. */
export function identityBatchedWindowsEnabled(config: IngestionConfig) {
  if (config.IDENTITY_BATCHED_WINDOWS !== "1") return false;
  assertIdentityBatchedWindowsConfiguration(config);
  return true;
}

/**
 * IDENTITY_BATCHED_PRIOR_DUPLICATES (default on inside batched mode): persist
 * the windows' consistent duplicate-prior signals as reviewed duplicates,
 * which the reader identity index unions. "0" records none.
 */
export function identityBatchedPriorDuplicatesEnabled(config: IngestionConfig) {
  return identityBatchedWindowsEnabled(config) && config.IDENTITY_BATCHED_PRIOR_DUPLICATES !== "0";
}

/** The window model. Defaults to the pipeline's local text model. */
export function identityBatchedWindowsModel(config: IngestionConfig) {
  return config.IDENTITY_BATCHED_WINDOWS_MODEL ?? config.OLLAMA_EXTRACTION_MODEL;
}

/**
 * The window request arm (IDENTITY_BATCHED_REQUEST, default "decided"); "full" is the v8 conversation.
 * IDENTITY_WINDOW_DISTINCTION_CAP=1 (default off) adds distinctionCap; unset or "0" leaves the arm, and
 * so every request, cache key and provenance block, unchanged.
 */
export function identityBatchedRequestArm(config: IngestionConfig): RequestArm {
  const value = config.IDENTITY_BATCHED_REQUEST ?? "decided";
  const shape: RequestArm = value === "compact" ? { compact: true } : value === "decided" ? { decidedList: true } : {};
  const arm = config.IDENTITY_MUST_COMPARE_CAP === "0" ? { ...shape, uncappedMustCompare: true } : shape;
  return config.IDENTITY_WINDOW_DISTINCTION_CAP === "1" ? { ...arm, distinctionCap: true } : arm;
}

/**
 * Local Ollama, or the Gateway when IDENTITY_BATCHED_WINDOWS_MODEL is
 * explicitly set to a provider/model id. The inherited default (the
 * pipeline's local text model) always stays local: Ollama names may contain
 * "/" too (hf.co/…, namespace/model), and a slash alone must never route a
 * local run to a paid provider.
 */
export function windowChatConfig(config: IngestionConfig, model: string) {
  return config.IDENTITY_BATCHED_WINDOWS_MODEL !== undefined && model.includes("/")
    ? { ...config, LLM_CHAT_PROVIDER: "vercel-ai-gateway" as const, AI_GATEWAY_MODEL: model }
    : { ...config, LLM_CHAT_PROVIDER: "ollama" as const, OLLAMA_EXTRACTION_MODEL: model };
}

/**
 * The flag replaces the comparison owner's per-referent conversation, so it is
 * only defined with shared prior handles. Any other
 * combination is a configuration error, not a fallback. The window model picks
 * its own transport (windowChatConfig): a provider/model id uses the Gateway.
 */
export function assertIdentityBatchedWindowsConfiguration(config: IngestionConfig) {
  if (config.IDENTITY_REVIEW_SHARED_PRIOR_HANDLES === "0")
    throw new Error("IDENTITY_BATCHED_WINDOWS_REQUIRES_SHARED_PRIOR_HANDLES");
}

type PriorTargetOf<T> = T extends { kind: "prior_candidate" } ? T : never;
type PriorTarget = PriorTargetOf<ChapterAssignmentReviewItem["targets"] extends Map<string, infer V> ? V : never>;

const priorTargetsOf = (item: ChapterAssignmentReviewItem) =>
  [...item.targets.values()].filter((target): target is PriorTarget => target.kind === "prior_candidate");

/**
 * The window input for a chapter's review items, plus the handle bijection
 * back to them. Window handles are r1.. in item (source) order and p1.. in
 * first-exposure order, the shape the offline prototype was validated on;
 * priors are keyed by the review's chapter-wide shared pN, so one stored prior
 * object is one window prior. Distinctions are the historian's, mapped onto
 * those priors and ordered by chapterDistinctions (shared with the freezer).
 */
export function buildBatchedChapterInput(input: {
  chapter: number;
  blocks: readonly SourceBlock[];
  items: readonly ChapterAssignmentReviewItem[];
}) {
  const itemByReferent = new Map<string, ChapterAssignmentReviewItem>();
  const windowPriorByReviewPrior = new Map<string, string>();
  const priors = new Map<string, FrozenPrior>();
  const referents = input.items.map((item, index) => {
    const r = `r${index + 1}`;
    itemByReferent.set(r, item);
    const cards = new Map(item.assignment.priorCandidates.map((card) => [card.candidateHandle, card]));
    const candidates: string[] = [];
    const exact: string[] = [];
    for (const target of priorTargetsOf(item)) {
      const card = cards.get(target.candidateHandle);
      if (!card) throw new Error("IDENTITY_BATCHED_PRIOR_CARD_MISSING");
      let p = windowPriorByReviewPrior.get(target.handle);
      if (!p) {
        p = `p${windowPriorByReviewPrior.size + 1}`;
        windowPriorByReviewPrior.set(target.handle, p);
        priors.set(p, priorFromCandidateCard(p, card as unknown as Record<string, unknown>));
      }
      addCandidateCardExcerpt(priors.get(p)!, card as unknown as Record<string, unknown>);
      if (!candidates.includes(p)) candidates.push(p);
      if (card.exactMatch && !exact.includes(p)) exact.push(p);
    }
    return {
      r,
      text: item.assignment.entity.preferredName,
      kind: item.assignment.entity.kind,
      b: item.assignment.entity.blockId,
      quote: item.assignment.entity.evidenceQuote,
      candidates,
      exact,
    };
  });
  for (const prior of priors.values()) collapseRepeatedHistory(prior);

  const links: FrozenDistinction[] = [];
  for (const item of input.items) {
    const byCandidate = new Map(priorTargetsOf(item).map((target) =>
      [target.candidateHandle, windowPriorByReviewPrior.get(target.handle)!]));
    for (const link of item.assignment.reviewedDistinctions ?? []) {
      const a = byCandidate.get(link.leftCandidateHandle);
      const b = byCandidate.get(link.rightCandidateHandle);
      if (a && b && a !== b) links.push({ a, b, ch: link.chapter });
    }
  }
  const chapter: FrozenChapter = {
    format: BATCHED_INPUT_FORMAT,
    chapter: input.chapter,
    source: input.blocks.map((block) => ({ b: block.id, text: block.text })),
    priors: [...priors.values()],
    distinctions: chapterDistinctions(links),
    referents,
  };
  const reviewPriorByWindowPrior = new Map([...windowPriorByReviewPrior].map(([review, window]) => [window, review]));
  return { chapter, itemByReferent, reviewPriorByWindowPrior };
}

/** Rewrites one accepted window decision from window handles to review handles. */
export function toReviewHandles(
  decision: BatchedDecision,
  binding: Pick<ReturnType<typeof buildBatchedChapterInput>, "itemByReferent" | "reviewPriorByWindowPrior">,
): BatchedDecision {
  const map = (handle: string) => {
    const mapped = handle.startsWith("r")
      ? binding.itemByReferent.get(handle)?.handle
      : binding.reviewPriorByWindowPrior.get(handle);
    if (!mapped) throw new Error("IDENTITY_BATCHED_HANDLE_UNKNOWN");
    return mapped;
  };
  return { ...decision, r: map(decision.r), cmp: decision.cmp.map((row) => ({ ...row, h: map(row.h) })) };
}

/**
 * Rewrites one window signal from window handles to review handles. The window
 * checks only that its priors were supplied, so a `via` that names no chapter
 * referent maps to null: the signal is kept as a trace, never guessed.
 */
export function signalToReviewHandles(
  signal: BatchedWindowOutput["priorDuplicates"][number],
  binding: Pick<ReturnType<typeof buildBatchedChapterInput>, "itemByReferent" | "reviewPriorByWindowPrior">,
): PriorDuplicateSignal | null {
  const referentHandle = binding.itemByReferent.get(signal.via)?.handle;
  const [left, right] = signal.priors.map((handle) => binding.reviewPriorByWindowPrior.get(handle));
  if (!referentHandle || !left || !right) return null;
  return { referentHandle, priorHandles: [left, right], rationale: signal.why };
}

const relationship = { same: "same_object", different: "different_objects", uncertain: "uncertain" } as const;

/**
 * Maps the model's accepted window decisions (already in review handles) onto
 * the comparison owner's contracts: one final decision per item (components
 * grouped from same rows only; a prior anchors on a member that retrieved it)
 * and one accepted comparison record per item, with every window row as a
 * typed comparison.
 */
export function assembleBatchedReview(input: {
  items: readonly ChapterAssignmentReviewItem[];
  blocks: readonly SourceBlock[];
  decisions: readonly BatchedDecision[];
}) {
  const order = new Map(input.items.map((item, index) => [item.handle, index]));
  const decided = new Map(input.decisions.map((decision) => [decision.r, decision]));
  for (const item of input.items) if (!decided.has(item.handle)) throw new Error("IDENTITY_BATCHED_DECISION_MISSING");
  if (decided.size !== input.items.length || input.decisions.length !== input.items.length)
    throw new Error("IDENTITY_BATCHED_DECISION_UNEXPECTED");
  const ownPriorTarget = (item: ChapterAssignmentReviewItem, handle: string) =>
    priorTargetsOf(item).find((target) => target.handle === handle);

  const uf = componentsOf(input.decisions);
  const groups = new Map<string, ChapterAssignmentReviewItem[]>();
  for (const item of input.items) {
    const root = uf.find(item.handle);
    groups.set(root, [...(groups.get(root) ?? []), item]);
  }
  const finalDecisions: ChapterAssignmentDecision[] = [];
  for (const members of groups.values()) {
    const priors = [...new Set(members.flatMap((member) =>
      sameOf(decided.get(member.handle)!).filter((handle) => handle.startsWith("p"))))];
    if (priors.length > 1) throw new Error("IDENTITY_BATCHED_COMPONENT_PRIOR_CONFLICT");
    const prior = priors[0];
    const anchor = prior ? members.find((member) => ownPriorTarget(member, prior)) : members[0];
    if (!anchor) throw new Error("IDENTITY_BATCHED_PRIOR_NOT_RETRIEVED");
    const resolved = Boolean(prior) || members.some((member) => decided.get(member.handle)!.ifNoPrior === "new");
    for (const member of members) {
      const decision = decided.get(member.handle)!;
      finalDecisions.push({
        referentHandle: member.handle,
        decision: !resolved ? "unresolved" : prior || member.handle !== anchor.handle ? "existing" : "new",
        targetHandle: !resolved ? null : member.handle !== anchor.handle ? anchor.handle : (prior ?? null),
        // The identity-only contract (designation scope off) carries a kind,
        // never text; naming owns names after the partition. A model null
        // (occurrence-only) falls back to extraction's own emitted kind, as
        // the legacy review's draft kinds do.
        designationKind: resolved ? decision.dk ?? member.assignment.entity.nameKind ?? "provisional" : null,
        rationale: batchedDecisionRationale,
      });
    }
  }
  finalDecisions.sort((a, b) => order.get(a.referentHandle)! - order.get(b.referentHandle)!);

  // A prior row binds to the subject's own candidate set when it retrieved
  // that prior, else to the first item that did: exposure, not judgment.
  const exposure = new Map<string, PriorTarget>();
  for (const item of input.items) for (const target of priorTargetsOf(item))
    if (!exposure.has(target.handle)) exposure.set(target.handle, target);
  const shown = input.blocks.map((block) => block.id);
  const acceptedComparisons: AcceptedIdentityComparison[] = input.items.map((item) => {
    const decision = decided.get(item.handle)!;
    return {
      referentHandle: item.handle,
      currentMeaning: decision.m,
      shownCompleteCurrentSourceBlockIds: shown,
      inspectedCompleteCurrentSourceBlockIds: [],
      candidateBindings: decision.cmp.map((row) => {
        if (row.h.startsWith("r")) return { candidateHandle: row.h, referentHandles: [row.h], priorTarget: null };
        const target = ownPriorTarget(item, row.h) ?? exposure.get(row.h);
        if (!target) throw new Error("IDENTITY_BATCHED_PRIOR_NOT_EXPOSED");
        return {
          candidateHandle: row.h,
          referentHandles: [],
          priorTarget: { candidateSetId: target.candidateSetId, candidateHandle: target.candidateHandle },
        };
      }),
      comparisons: decision.cmp.map((row) => ({
        candidateHandle: row.h,
        candidateMeaning: row.hm,
        rationale: batchedRowRationale,
        relationship: relationship[row.rel],
      })),
    };
  });
  return { decisions: finalDecisions, acceptedComparisons };
}

class BatchedWindowIssues extends Error {
  constructor(readonly issues: string[]) {
    super("IDENTITY_BATCHED_WINDOW_CONTROLLER_ISSUES");
  }
}

/**
 * One window's request through the production controller: the request
 * builder, the opaque-identifier check, structured output with the mechanical
 * windowIssues repair turns, and the transport's whole-operation retries.
 * `config` is already the window transport (windowChatConfig). Shared by the
 * chapter loop below and by private replay harnesses, so a replay sends what
 * production would send.
 */
export async function requestBatchedWindow(input: {
  config: IngestionConfig;
  chapter: FrozenChapter;
  windows: readonly string[][];
  index: number;
  history: ReadonlyArray<{ index: number; content: string }>;
  accepted: ReadonlyArray<BatchedDecision>;
  arm: RequestArm;
}) {
  const { chapter, windows, index, accepted, arm } = input;
  const messages = buildWindowMessages(chapter, windows, index, input.history, arm);
  const request = JSON.stringify(messages);
  if (opaqueIdentifiersIn(request).length > 0) throw new Error("IDENTITY_BATCHED_REQUEST_OPAQUE_ID");
  const invalid: Array<{ repairAttempt: number; content: string; error: string }> = [];
  const started = Date.now();
  const output: BatchedWindowOutput = await structuredChat(input.config, batchedWindowOutputSchema, messages, {
    operation: "identity_batched_window",
    think: false,
    numPredict: batchedWindowSettings.numPredict,
    numContext: batchedWindowSettings.numContext,
    maxRepairs: batchedWindowSettings.maxRepairs,
    timeoutMs: batchedWindowSettings.timeoutMs,
    validateOutput: (candidate) => {
      const issues = windowIssues(chapter, windows, index, accepted, candidate, arm);
      if (issues.length > 0) throw new BatchedWindowIssues(issues);
    },
    repairFeedback: (error) => error instanceof BatchedWindowIssues
      ? `The answer cannot be accepted yet:\n- ${error.issues.join("\n- ")}\nReturn the complete corrected JSON for this message, deciding only the referents in its decide list.`
      : null,
    onInvalidOutput: (event) => invalid.push({
      repairAttempt: event.repairAttempt,
      content: event.content,
      error: event.error instanceof BatchedWindowIssues ? event.error.issues.join(" | ") : String(event.error),
    }),
  });
  return { output, invalid, requestSha256: sha256(request), started };
}

/**
 * Runs every window in order and returns the comparison owner's result shape.
 * A window that cannot satisfy the mechanical checks after its repair turns
 * fails the chapter (fail-closed, like the comparison owner); the transport's
 * whole-operation retry contract applies to transport and generation failures.
 */
export async function reviewIdentityBatchedWindows(input: {
  config: IngestionConfig;
  chapter: number;
  blocks: readonly SourceBlock[];
  items: readonly ChapterAssignmentReviewItem[];
}) {
  if (!identityBatchedWindowsEnabled(input.config)) throw new Error("IDENTITY_BATCHED_WINDOWS_DISABLED");
  const binding = buildBatchedChapterInput(input);
  const { chapter } = binding;
  const windows = planWindows(chapter.referents, batchedWindowSettings.windowSize);
  const model = identityBatchedWindowsModel(input.config);
  const config = windowChatConfig(input.config, model);
  const arm = identityBatchedRequestArm(input.config);
  const history: Array<{ index: number; content: string }> = [];
  const accepted: BatchedDecision[] = [];
  const priorDuplicateSignals: PriorDuplicateSignal[] = [];
  const toolTrace: Array<{ toolName: string; arguments: unknown; result: unknown }> = [{
    // Window handles are request-local; this is the bijection to review handles.
    toolName: "identity_batched_handles",
    arguments: { promptVersion: BATCHED_PROMPT_VERSION, inputFormat: BATCHED_INPUT_FORMAT, model, arm },
    result: {
      referents: Object.fromEntries([...binding.itemByReferent].map(([r, item]) => [r, item.handle])),
      priors: Object.fromEntries(binding.reviewPriorByWindowPrior),
    },
  }];
  for (let index = 0; index < windows.length; index += 1) {
    const { output, invalid, requestSha256, started } = await requestBatchedWindow({
      config, chapter, windows, index, history, accepted, arm,
    });
    accepted.push(...output.decisions);
    for (const signal of output.priorDuplicates) {
      const mapped = signalToReviewHandles(signal, binding);
      if (mapped) priorDuplicateSignals.push(mapped);
    }
    history.push({ index, content: JSON.stringify(output) });
    toolTrace.push({
      toolName: "identity_batched_window",
      arguments: {
        promptVersion: BATCHED_PROMPT_VERSION,
        model,
        arm,
        window: `${index + 1} of ${windows.length}`,
        referents: windows[index],
        requestSha256,
      },
      result: { output, invalid, wallMs: Date.now() - started },
    });
    process.stdout.write(`${JSON.stringify({
      stage: "identity_batched_window",
      chapter: input.chapter,
      window: `${index + 1}/${windows.length}`,
      referents: windows[index]!.length,
      repairs: invalid.length,
      wallMs: Date.now() - started,
      priorDuplicates: output.priorDuplicates.length,
    })}\n`);
  }
  const assembled = assembleBatchedReview({
    items: input.items,
    blocks: input.blocks,
    decisions: accepted.map((decision) => toReviewHandles(decision, binding)),
  });
  return {
    review: { decisions: assembled.decisions },
    toolTrace,
    acceptedComparisons: assembled.acceptedComparisons,
    priorDuplicateSignals,
  };
}
