import { z } from "zod";
import type { AcceptedIdentityComparison } from "./identity-context";
import type { Member, ObjectGroup } from "./identity-review-comparisons";
import type { ReconsiderationInput } from "./identity-review-reconsideration";
import type { buildReconsiderationScope } from "./identity-review-reconsideration";

type Scope = ReturnType<typeof buildReconsiderationScope>;
type Binding = AcceptedIdentityComparison["candidateBindings"][number];
type Judgment = AcceptedIdentityComparison["comparisons"][number];
type Relationship = Judgment["relationship"];
type PriorOption = Scope["priorOptions"][number];

const relationship = z.enum(["same_object", "different_objects", "uncertain"]);
const priorReceiptFields = {
  priorKey: z.string().min(1), anchorReferentHandle: z.string().min(1),
  candidateSetId: z.string().min(1).optional(), candidateHandle: z.string().min(1).optional(),
};
const endpoint = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("referent"), referentHandle: z.string().min(1) }).strict(),
  z.object({ kind: z.literal("prior"), ...priorReceiptFields }).strict(),
  // This means the exact frozen candidate binding, never a reconstructed group.
  z.object({ kind: z.literal("original"), rowId: z.string().min(1) }).strict(),
  // A fresh judgment can address an explicitly named, coherent composite
  // without being expanded into model-unspoken singleton judgments.
  z.object({ kind: z.literal("composite"), referentHandles: z.array(z.string().min(1)).min(1),
    priorKey: z.string().min(1).nullable(), anchorReferentHandle: z.string().min(1).nullable(),
    candidateSetId: z.string().min(1).optional(), candidateHandle: z.string().min(1).optional(),
  }).strict(),
]);
const freshJudgment = z.object({
  relationship,
  candidateMeaning: z.string().trim().min(1),
  rationale: z.string().trim().min(1),
  evidenceBlockIds: z.array(z.string().min(1)).min(1),
}).strict();
const meaning = z.discriminatedUnion("action", [
  z.object({ referentHandle: z.string().min(1), action: z.literal("keep") }).strict(),
  z.object({
    referentHandle: z.string().min(1), action: z.literal("rewrite"),
    currentMeaning: z.string().trim().min(1),
    evidenceBlockId: z.string().min(1), evidenceQuote: z.string().min(1),
  }).strict(),
]);

/** A proposal by the identity owner. It contains judgments and explicit
 * per-occurrence choices, not a second, potentially contradictory partition. */
export const reconsiderationDeltaResponseSchema = z.object({
  retainedRowIds: z.array(z.string().min(1)),
  replacedRows: z.array(z.object({
    rowId: z.string().min(1),
    replacements: z.array(freshJudgment.extend({ endpoint })).min(1),
  }).strict()),
  bridgingJudgments: z.array(freshJudgment.extend({
    judgmentId: z.string().min(1),
    leftReferentHandle: z.string().min(1),
    rightEndpoint: endpoint,
  })),
  unanchoredChoices: z.array(z.object({
    referentHandle: z.string().min(1),
    decision: z.enum(["new", "unresolved"]),
  }).strict()),
  meanings: z.array(meaning),
}).strict();
export type ReconsiderationDeltaResponse = z.infer<typeof reconsiderationDeltaResponseSchema>;

type Endpoint = z.infer<typeof endpoint>;
type Row = Scope["rows"][number];
type Active = { judgment: Judgment; binding: Binding; rowId: string; retained: boolean };
type Edge = { subject: string; nodes: string[]; relationship: Relationship; coordinate: string; priorReceipt?: PriorOption };

export class ReconsiderationDeltaProtocolError extends Error {
  readonly stallKey: string;
  constructor(readonly code: string, readonly coordinates: readonly string[]) {
    const stallKey = `IDENTITY_RECONSIDERATION_DELTA_${code}`;
    super(`OLLAMA_STRUCTURED_SCHEMA_INVALID:${stallKey}${coordinates.length ? `:${coordinates.join(":")}` : ""}`);
    this.name = "ReconsiderationDeltaProtocolError";
    this.stallKey = stallKey;
  }
}
const invalid = (code: string, ...coordinates: string[]): never => {
  throw new ReconsiderationDeltaProtocolError(code, coordinates);
};
const invalidInput = (code: string, ...coordinates: string[]): never => {
  throw new Error(`IDENTITY_RECONSIDERATION_DELTA_INPUT_${code}${coordinates.length ? `:${coordinates.join(":")}` : ""}`);
};
const distinct = <T>(values: readonly T[]) => new Set(values).size === values.length;
const referentNode = (handle: string) => `r:${handle}`;
const priorNode = (key: string) => `p:${key}`;

/** An exact original receipt may have several aliases for the same published
 * root. Its selecting referent, candidate set, and candidate handle remain
 * bound; a root key alone does not grant a new selectable destination. */
function originalOptions(input: ReconsiderationInput): PriorOption[] {
  const items = input.groups.flatMap((group) => group.members.map((member) => member.item)).concat(input.current);
  const byHandle = new Map(items.map((item) => [item.handle, item]));
  if (byHandle.size !== items.length) invalidInput("ORIGINAL_REFERENT_DUPLICATE");
  const options = items.flatMap((item) => [...item.targets.values()].flatMap((target) =>
    target.kind === "prior_candidate"
      ? [{ key: input.priorObjectHandle(target), anchor: item, target }]
      : []));
  const receiptKeys = new Map<string, string>();
  for (const option of options) {
    const id = `${option.target.candidateSetId}\u0000${option.target.candidateHandle}`;
    const old = receiptKeys.get(id);
    if (old && old !== option.key) invalidInput("PRIOR_RECEIPT_ROOT_CONFLICT", option.anchor.handle, id);
    receiptKeys.set(id, option.key);
  }
  return options;
}

function receiptForBinding(binding: Binding, options: readonly PriorOption[], coordinate: string): PriorOption | null {
  if (!binding.priorTarget) return null;
  const matches = options.filter((option) =>
    option.target.candidateSetId === binding.priorTarget?.candidateSetId &&
    option.target.candidateHandle === binding.priorTarget?.candidateHandle);
  if (!matches.length || matches.some((option) => option.key !== matches[0]!.key ||
    option.anchor.handle !== matches[0]!.anchor.handle)) invalidInput("PRIOR_RECEIPT_INVALID", coordinate);
  return matches[0]!;
}

/** Compile a complete private replacement without mutating source rows or
 * groups. The caller can apply the returned plan only after this succeeds. */
export function compileReconsiderationDelta(
  input: ReconsiderationInput,
  scope: Scope,
  rawResponse: ReconsiderationDeltaResponse,
  inspectedBlockIds: readonly string[],
) {
  const parsed = reconsiderationDeltaResponseSchema.safeParse(rawResponse);
  const response = parsed.success ? parsed.data : invalid("SCHEMA_SHAPE", ...parsed.error.issues.map((issue) =>
    issue.path.length ? issue.path.map(String).join(".") : "$"));
  const affected = new Set(scope.affected.map((item) => item.handle));
  if (affected.size !== scope.affected.length || !affected.has(input.current.handle)) invalidInput("AFFECTED_SCOPE_INVALID");
  const originals = originalOptions(input);
  const originalRows = new Map<string, Row>();
  for (const row of scope.rows) {
    if (originalRows.has(row.id)) invalidInput("ORIGINAL_ROW_DUPLICATE", row.id);
    originalRows.set(row.id, row);
  }
  const byRecord = new Map(input.comparisons.map((record) => [record.referentHandle, record]));
  if (byRecord.size !== input.comparisons.length) invalidInput("ORIGINAL_RECORD_DUPLICATE");
  for (const record of input.comparisons) {
    const bindingHandles = record.candidateBindings.map((binding) => binding.candidateHandle);
    const judgmentHandles = record.comparisons.map((judgment) => judgment.candidateHandle);
    if (!distinct(bindingHandles) || !distinct(judgmentHandles) ||
      judgmentHandles.some((handle) => !bindingHandles.includes(handle)))
      invalidInput("ORIGINAL_RECORD_BINDINGS_INVALID", record.referentHandle);
  }
  for (const handle of affected)
    if (!byRecord.has(handle)) invalidInput("ORIGINAL_RECORD_MISSING", handle);
  const members = new Map(input.groups.flatMap((group) => group.members.map((member) => [member.item.handle, member] as const)));
  members.set(input.current.handle, input.currentMember);
  for (const record of input.comparisons) {
    if (!members.has(record.referentHandle))
      invalidInput("ORIGINAL_SUBJECT_UNKNOWN", record.referentHandle);
    for (const binding of record.candidateBindings)
      for (const handle of binding.referentHandles)
        if (!members.has(handle))
          invalidInput("ORIGINAL_ENDPOINT_UNKNOWN", record.referentHandle,
            binding.candidateHandle, handle);
  }
  const exposed = new Set(scope.shownBlocks.map((block) => block.id));
  const inspected = new Set(inspectedBlockIds);
  const source = new Map(input.blocks.map((block) => [block.id, block.text]));
  for (const id of exposed)
    if (!source.has(id)) invalidInput("SHOWN_BLOCK_UNKNOWN", id);
  for (const id of inspected)
    if (!source.has(id)) invalidInput("INSPECTED_BLOCK_UNKNOWN", id);
  const checkOriginalExposure = (ids: readonly string[] | undefined, coordinate: string) => {
    for (const id of ids ?? [])
      if (!source.has(id)) invalidInput("ORIGINAL_EXPOSURE_BLOCK_UNKNOWN", coordinate, id);
  };
  for (const record of input.comparisons) {
    checkOriginalExposure(record.shownCompleteCurrentSourceBlockIds, `${record.referentHandle}:shown`);
    checkOriginalExposure(record.inspectedCompleteCurrentSourceBlockIds, `${record.referentHandle}:inspected`);
    checkOriginalExposure(record.meaningShownCompleteCurrentSourceBlockIds, `${record.referentHandle}:meaningShown`);
    checkOriginalExposure(record.meaningInspectedCompleteCurrentSourceBlockIds, `${record.referentHandle}:meaningInspected`);
    for (const [index, judgment] of record.comparisons.entries()) {
      checkOriginalExposure(judgment.shownCompleteCurrentSourceBlockIds, `${record.referentHandle}:${index}:shown`);
      checkOriginalExposure(judgment.inspectedCompleteCurrentSourceBlockIds, `${record.referentHandle}:${index}:inspected`);
    }
  }
  const requireSource = (ids: readonly string[], coordinate: string) => {
    if (!ids.length || !distinct(ids)) invalid("SOURCE_IDS_INVALID", coordinate);
    for (const id of ids)
      if (!source.has(id) || (!exposed.has(id) && !inspected.has(id))) invalid("SOURCE_NOT_EXPOSED", coordinate, id);
  };

  const meaningByHandle = new Map<string, ReconsiderationDeltaResponse["meanings"][number]>();
  for (const entry of response.meanings) {
    if (!affected.has(entry.referentHandle)) invalid("MEANING_FOREIGN", entry.referentHandle);
    if (meaningByHandle.has(entry.referentHandle)) invalid("MEANING_DUPLICATE", entry.referentHandle);
    meaningByHandle.set(entry.referentHandle, entry);
    if (entry.action === "keep") {
      if (!byRecord.has(entry.referentHandle)) invalid("MEANING_KEEP_WITHOUT_ORIGINAL", entry.referentHandle);
    } else {
      requireSource([entry.evidenceBlockId], `meaning:${entry.referentHandle}`);
      if (!source.get(entry.evidenceBlockId)!.includes(entry.evidenceQuote))
        invalid("MEANING_QUOTE_INVALID", entry.referentHandle, entry.evidenceBlockId);
    }
  }
  for (const handle of affected)
    if (!meaningByHandle.has(handle)) invalid("MEANING_MISSING", handle);

  const retained = new Set<string>();
  for (const id of response.retainedRowIds) {
    if (!originalRows.has(id)) invalid("RETAIN_ROW_FOREIGN", id);
    if (retained.has(id)) invalid("RETAIN_ROW_DUPLICATE", id);
    retained.add(id);
  }
  const replaced = new Map<string, ReconsiderationDeltaResponse["replacedRows"][number]>();
  for (const entry of response.replacedRows) {
    if (!originalRows.has(entry.rowId)) invalid("REPLACE_ROW_FOREIGN", entry.rowId);
    if (replaced.has(entry.rowId) || retained.has(entry.rowId)) invalid("ROW_DISPOSITION_DUPLICATE", entry.rowId);
    replaced.set(entry.rowId, entry);
  }
  for (const id of originalRows.keys())
    if (!retained.has(id) && !replaced.has(id)) invalid("ROW_COVERAGE_MISSING", id);

  const priorReceipt = (selected: {
    priorKey: string; anchorReferentHandle: string;
    candidateSetId?: string; candidateHandle?: string;
  }, coordinate: string, fresh: boolean): PriorOption => {
    const { priorKey: key, anchorReferentHandle: anchor, candidateSetId, candidateHandle } = selected;
    if ((candidateSetId === undefined) !== (candidateHandle === undefined))
      invalid("PRIOR_RECEIPT_PAIR_INCOMPLETE", coordinate);
    const matches = originals.filter((option) => option.key === key && option.anchor.handle === anchor &&
      (candidateSetId === undefined || option.target.candidateSetId === candidateSetId) &&
      (candidateHandle === undefined || option.target.candidateHandle === candidateHandle));
    if (!matches.length) invalid("PRIOR_NOT_IN_ANCHOR_ORIGINAL_SET", coordinate, anchor, key);
    if (matches.length > 1 && candidateSetId === undefined)
      invalid("PRIOR_RECEIPT_AMBIGUOUS", coordinate, anchor, key);
    if (fresh && (!affected.has(anchor) || !scope.selectablePriorKeys.has(key)))
      invalid("PRIOR_NOT_SELECTABLE", coordinate, anchor, key);
    return matches[0]!;
  };
  const endpointNodes = (selected: Endpoint, coordinate: string, row: Row | null): { nodes: string[]; receipt?: PriorOption; binding: Binding } => {
    if (selected.kind === "referent") {
      if (!affected.has(selected.referentHandle) &&
        !row?.binding.referentHandles.includes(selected.referentHandle))
        invalid("ENDPOINT_REFERENT_OUT_OF_SCOPE", coordinate, selected.referentHandle);
      return { nodes: [referentNode(selected.referentHandle)], binding: {
        candidateHandle: "", referentHandles: [selected.referentHandle], priorTarget: null,
      } };
    }
    if (selected.kind === "prior") {
      const oldReceipt = row ? receiptForBinding(row.binding, originals, row.id) : null;
      const isOldEndpoint = oldReceipt?.key === selected.priorKey;
      const receipt = priorReceipt(selected, coordinate, !isOldEndpoint);
      if (!isOldEndpoint && !scope.priorOptions.some((option) => option.key === receipt.key &&
        option.anchor.handle === receipt.anchor.handle &&
        option.target.candidateSetId === receipt.target.candidateSetId &&
        option.target.candidateHandle === receipt.target.candidateHandle))
        invalid("PRIOR_NOT_IN_AFFECTED_SET", coordinate, selected.priorKey);
      return { nodes: [priorNode(receipt.key)], receipt, binding: {
        candidateHandle: "", referentHandles: [],
        priorTarget: { candidateSetId: receipt.target.candidateSetId, candidateHandle: receipt.target.candidateHandle },
      } };
    }
    if (selected.kind === "composite") {
      if (!distinct(selected.referentHandles)) invalid("COMPOSITE_MEMBER_DUPLICATE", coordinate);
      for (const handle of selected.referentHandles)
        if (!affected.has(handle) && !row?.binding.referentHandles.includes(handle))
          invalid("COMPOSITE_MEMBER_OUT_OF_SCOPE", coordinate, handle);
      const hasPrior = selected.priorKey !== null;
      if (hasPrior !== (selected.anchorReferentHandle !== null) ||
        (!hasPrior && (selected.candidateSetId !== undefined || selected.candidateHandle !== undefined)))
        invalid("COMPOSITE_PRIOR_INCOMPLETE", coordinate);
      if (hasPrior && !selected.referentHandles.includes(selected.anchorReferentHandle!))
        invalid("COMPOSITE_PRIOR_ANCHOR_NOT_MEMBER", coordinate, selected.anchorReferentHandle!);
      const oldReceipt = row ? receiptForBinding(row.binding, originals, row.id) : null;
      const isOldEndpoint = hasPrior && oldReceipt?.key === selected.priorKey;
      const receipt = hasPrior ? priorReceipt({ priorKey: selected.priorKey!,
        anchorReferentHandle: selected.anchorReferentHandle!,
        ...(selected.candidateSetId === undefined ? {} : { candidateSetId: selected.candidateSetId }),
        ...(selected.candidateHandle === undefined ? {} : { candidateHandle: selected.candidateHandle }),
      }, coordinate, !isOldEndpoint) : null;
      if (receipt && !isOldEndpoint && !scope.priorOptions.some((option) =>
        option.key === receipt.key && option.anchor.handle === receipt.anchor.handle &&
        option.target.candidateSetId === receipt.target.candidateSetId &&
        option.target.candidateHandle === receipt.target.candidateHandle))
        invalid("PRIOR_NOT_IN_AFFECTED_SET", coordinate, receipt.key);
      const nodes = selected.referentHandles.map(referentNode);
      if (receipt) nodes.push(priorNode(receipt.key));
      return { nodes, ...(receipt ? { receipt } : {}), binding: {
        candidateHandle: "", referentHandles: [...selected.referentHandles],
        priorTarget: receipt ? { candidateSetId: receipt.target.candidateSetId,
          candidateHandle: receipt.target.candidateHandle } : null,
      } };
    }
    if (row === null || selected.rowId !== row.id) invalid("ORIGINAL_ENDPOINT_FOREIGN", coordinate, selected.rowId);
    const originalRow = row!;
    const receipt = receiptForBinding(originalRow.binding, originals, originalRow.id);
    const nodes = originalRow.binding.referentHandles.map(referentNode);
    if (receipt) nodes.push(priorNode(receipt.key));
    if (!nodes.length) invalidInput("ORIGINAL_ENDPOINT_EMPTY", originalRow.id);
    return { nodes, ...(receipt ? { receipt } : {}), binding: originalRow.binding };
  };

  const activeByRow = new Map<string, Active[]>();
  const edges: Edge[] = [];
  const addEdge = (subject: string, resolved: ReturnType<typeof endpointNodes>, label: Relationship, coordinate: string) => {
    edges.push({ subject: referentNode(subject), nodes: resolved.nodes, relationship: label, coordinate,
      ...(resolved.receipt ? { priorReceipt: resolved.receipt } : {}) });
  };
  for (const row of scope.rows) {
    if (retained.has(row.id)) {
      const resolved = endpointNodes({ kind: "original", rowId: row.id }, `retained:${row.id}`, row);
      addEdge(row.record.referentHandle, resolved, row.judgment.relationship, `retained:${row.id}`);
      activeByRow.set(row.id, [{ rowId: row.id, judgment: row.judgment, binding: row.binding, retained: true }]);
      continue;
    }
    const proposal = replaced.get(row.id)!;
    const original = endpointNodes({ kind: "original", rowId: row.id }, `original:${row.id}`, row);
    const covered = new Set<string>();
    const usedEndpoints = new Set<string>();
    const active: Active[] = [];
    proposal.replacements.forEach((replacement, index) => {
      const coordinate = `replaced:${row.id}:${index}`;
      requireSource(replacement.evidenceBlockIds, coordinate);
      const resolved = endpointNodes(replacement.endpoint, coordinate, row);
      for (const node of resolved.nodes) covered.add(node);
      const endpointKey = JSON.stringify([...resolved.nodes].sort());
      if (usedEndpoints.has(endpointKey)) invalid("REPLACEMENT_ENDPOINT_DUPLICATE", row.id, String(index));
      usedEndpoints.add(endpointKey);
      addEdge(row.record.referentHandle, resolved, replacement.relationship, coordinate);
      const candidateHandle = `delta:${input.current.handle}:${row.id}:${index}`;
      active.push({ rowId: row.id, retained: false, binding: {
        ...resolved.binding, candidateHandle,
      }, judgment: {
        candidateHandle, candidateMeaning: replacement.candidateMeaning,
        rationale: replacement.rationale, relationship: replacement.relationship,
        shownCompleteCurrentSourceBlockIds: [...exposed],
        inspectedCompleteCurrentSourceBlockIds: [...inspected],
      } });
    });
    for (const node of original.nodes)
      if (!covered.has(node)) invalid("OLD_ENDPOINT_NOT_REJUDGED", row.id, node);
    activeByRow.set(row.id, active);
  }

  const bridges = new Map<string, Active>();
  for (const bridge of response.bridgingJudgments) {
    if (bridges.has(bridge.judgmentId)) invalid("BRIDGE_ID_DUPLICATE", bridge.judgmentId);
    if (!affected.has(bridge.leftReferentHandle)) invalid("BRIDGE_SUBJECT_FOREIGN", bridge.judgmentId, bridge.leftReferentHandle);
    if (bridge.rightEndpoint.kind === "original") invalid("BRIDGE_ORIGINAL_FORBIDDEN", bridge.judgmentId);
    const coordinate = `bridge:${bridge.judgmentId}`;
    requireSource(bridge.evidenceBlockIds, coordinate);
    const resolved = endpointNodes(bridge.rightEndpoint, coordinate, null);
    addEdge(bridge.leftReferentHandle, resolved, bridge.relationship, coordinate);
    const candidateHandle = `delta:bridge:${input.current.handle}:${bridge.judgmentId}`;
    bridges.set(bridge.judgmentId, { rowId: coordinate, retained: false,
      binding: { ...resolved.binding, candidateHandle },
      judgment: { candidateHandle, candidateMeaning: bridge.candidateMeaning,
        rationale: bridge.rationale, relationship: bridge.relationship,
        shownCompleteCurrentSourceBlockIds: [...exposed], inspectedCompleteCurrentSourceBlockIds: [...inspected] } });
  }

  // Frozen outside components are accepted history. Affected components are
  // deliberately NOT seeded from oldGroups: only the owner's active positive
  // judgments may connect them again.
  const parent = new Map<string, string>();
  const roots = new Map<string, Set<string>>();
  const ensure = (node: string) => {
    if (!parent.has(node)) { parent.set(node, node); roots.set(node, node.startsWith("p:") ? new Set([node]) : new Set()); }
  };
  const find = (node: string): string => {
    ensure(node);
    const old = parent.get(node)!;
    if (old === node) return node;
    const top = find(old);
    parent.set(node, top);
    return top;
  };
  const union = (left: string, right: string, coordinate: string) => {
    const a = find(left), b = find(right);
    if (a === b) return;
    const joined = new Set([...roots.get(a)!, ...roots.get(b)!]);
    if (joined.size > 1) invalid("PUBLISHED_ROOTS_MERGE", coordinate, ...joined);
    parent.set(b, a);
    roots.set(a, joined);
  };
  for (const handle of affected) ensure(referentNode(handle));
  for (const option of originals) ensure(priorNode(option.key));
  for (const group of input.groups) {
    if (scope.oldGroups.includes(group)) continue;
    const nodes = group.members.map((member) => referentNode(member.item.handle));
    if (group.prior) nodes.push(priorNode(group.prior.key));
    for (const node of nodes) ensure(node);
    for (const node of nodes.slice(1)) union(nodes[0]!, node, "outside-group");
  }
  for (const edge of edges) {
    if (edge.relationship !== "same_object") continue;
    if (edge.priorReceipt && !scope.selectablePriorKeys.has(edge.priorReceipt.key))
      invalid("PRIOR_ROOT_NOT_SELECTABLE", edge.coordinate, edge.priorReceipt.key);
    const before = [...edge.nodes, edge.subject].map(find);
    const outside = [...edge.nodes, edge.subject].some((node) => node.startsWith("r:") && !affected.has(node.slice(2)));
    const touchesAffected = [...edge.nodes, edge.subject].some((node) => node.startsWith("r:") && affected.has(node.slice(2)));
    if (outside && touchesAffected && new Set(before).size > 1) invalid("OUTSIDE_COMPONENT_JOIN", edge.coordinate);
    for (const node of edge.nodes) union(edge.subject, node, edge.coordinate);
  }
  for (const group of input.groups) {
    if (scope.oldGroups.includes(group)) continue;
    for (const member of group.members)
      if ([...affected].some((handle) => find(referentNode(handle)) === find(referentNode(member.item.handle))))
        invalid("OUTSIDE_COMPONENT_JOIN", member.item.handle);
  }
  for (const edge of edges) {
    const subject = find(edge.subject);
    const endpoints = new Set(edge.nodes.map(find));
    if (endpoints.size !== 1) invalid(edge.coordinate.startsWith("retained:") ? "RETAIN_BINDING_BROKEN" : "ORIGINAL_ENDPOINT_BROKEN", edge.coordinate, ...edge.nodes);
    const candidate = [...endpoints][0]!;
    if (edge.relationship === "same_object" && subject !== candidate) invalid("SAME_OBJECT_FINAL_CONFLICT", edge.coordinate);
    if (edge.relationship === "different_objects" && subject === candidate) invalid("DIFFERENT_OBJECTS_FINAL_CONFLICT", edge.coordinate);
  }

  const classes = new Map<string, string[]>();
  for (const handle of affected) {
    const key = find(referentNode(handle));
    const list = classes.get(key) ?? [];
    list.push(handle);
    classes.set(key, list);
  }
  const choices = new Map<string, "new" | "unresolved">();
  for (const choice of response.unanchoredChoices) {
    if (!affected.has(choice.referentHandle)) invalid("CHOICE_REFERENT_FOREIGN", choice.referentHandle);
    const key = find(referentNode(choice.referentHandle));
    if (roots.get(key)!.size) invalid("CHOICE_ON_PRIOR_CLASS", choice.referentHandle);
    if (choices.has(key)) invalid("CHOICE_CLASS_DUPLICATE", choice.referentHandle);
    choices.set(key, choice.decision);
  }
  for (const key of classes.keys())
    if (!roots.get(key)!.size && !choices.has(key)) invalid("CHOICE_CLASS_MISSING", classes.get(key)![0]!);

  const priorReceipts = edges.filter((edge) => edge.relationship === "same_object" && edge.priorReceipt)
    .map((edge) => edge.priorReceipt!);
  const groupByClass = new Map<string, ObjectGroup>();
  const sourceOrder = (handle: string) => {
    const number = Number(handle.slice(1));
    return Number.isFinite(number) ? number : Number.MAX_SAFE_INTEGER;
  };
  for (const [key, handles] of classes) {
    const root = [...roots.get(key)!][0];
    const receipt = root ? priorReceipts.find((option) => priorNode(option.key) === root &&
      find(referentNode(option.anchor.handle)) === key) : undefined;
    if (root && !receipt) invalid("PRIOR_ANCHOR_NOT_MEMBER", root);
    const groupMembers: Member[] = handles.map((handle) => members.get(handle) ?? invalidInput("MEMBER_MISSING", handle));
    groupMembers.sort((a, b) => sourceOrder(a.item.handle) - sourceOrder(b.item.handle) ||
      a.item.handle.localeCompare(b.item.handle));
    groupByClass.set(key, { members: groupMembers,
      ...(receipt ? { prior: { key: receipt.key, anchor: receipt.anchor, target: receipt.target } } : {}),
      createNew: !root && choices.get(key) === "new" });
  }

  const rowIdByRecord = new Map<string, Map<number, string>>();
  for (const row of scope.rows) {
    const index = Number(row.id.slice(row.id.lastIndexOf(":") + 1));
    const rows = rowIdByRecord.get(row.record.referentHandle) ?? new Map<number, string>();
    rows.set(index, row.id);
    rowIdByRecord.set(row.record.referentHandle, rows);
  }
  const bridgesBySubject = new Map<string, Active[]>();
  for (const bridge of response.bridgingJudgments) {
    const list = bridgesBySubject.get(bridge.leftReferentHandle) ?? [];
    list.push(bridges.get(bridge.judgmentId)!);
    bridgesBySubject.set(bridge.leftReferentHandle, list);
  }
  const comparisons = input.comparisons.map((record) => {
    const rows = rowIdByRecord.get(record.referentHandle);
    const added = bridgesBySubject.get(record.referentHandle) ?? [];
    const changedMeaning = meaningByHandle.get(record.referentHandle);
    if (!rows && !added.length && changedMeaning?.action !== "rewrite") return record;
    const oldBindings = new Map(record.candidateBindings.map((binding) => [binding.candidateHandle, binding]));
    const newJudgments: Judgment[] = [];
    const newBindings: Binding[] = [];
    const rowSubjectMeanings = { ...record.rowSubjectMeanings };
    for (const [index, judgment] of record.comparisons.entries()) {
      const id = rows?.get(index);
      if (!id) {
        newJudgments.push(judgment);
        newBindings.push(oldBindings.get(judgment.candidateHandle)!);
        if (changedMeaning?.action === "rewrite")
          rowSubjectMeanings[judgment.candidateHandle] ??= record.currentMeaning;
        continue;
      }
      for (const active of activeByRow.get(id)!) {
        newJudgments.push(active.judgment);
        newBindings.push(active.binding);
        if (active.retained) {
          if (changedMeaning?.action === "rewrite")
            rowSubjectMeanings[active.judgment.candidateHandle] ??= record.currentMeaning;
        } else {
          rowSubjectMeanings[active.judgment.candidateHandle] = changedMeaning?.action === "rewrite"
            ? changedMeaning.currentMeaning
            : changedMeaning?.action === "keep"
              ? record.currentMeaning
              : (record.rowSubjectMeanings?.[judgment.candidateHandle] ?? record.currentMeaning);
        }
      }
    }
    for (const active of added) {
      newJudgments.push(active.judgment);
      newBindings.push(active.binding);
      rowSubjectMeanings[active.judgment.candidateHandle] = changedMeaning?.action === "rewrite"
        ? changedMeaning.currentMeaning : record.currentMeaning;
    }
    if (!distinct(newJudgments.map((judgment) => judgment.candidateHandle)) ||
      !distinct(newBindings.map((binding) => binding.candidateHandle)))
      invalid("ACTIVE_HANDLE_DUPLICATE", record.referentHandle);
    return { ...record,
      ...(changedMeaning?.action === "rewrite" ? {
        currentMeaning: changedMeaning.currentMeaning,
        meaningShownCompleteCurrentSourceBlockIds: [...exposed],
        meaningInspectedCompleteCurrentSourceBlockIds: [...inspected],
      } : {}),
      rowSubjectMeanings,
      comparisons: newJudgments, candidateBindings: newBindings,
    };
  });
  for (const handle of bridgesBySubject.keys())
    if (!byRecord.has(handle)) invalid("BRIDGE_SUBJECT_RECORD_MISSING", handle);

  // Validate the final active ledger, including rows whose subject is outside
  // the affected set. Frozen candidate snapshots are never rewritten to fit a
  // proposed partition.
  for (const record of comparisons) {
    const bindings = new Map(record.candidateBindings.map((binding) => [binding.candidateHandle, binding]));
    for (const judgment of record.comparisons) {
      const binding = bindings.get(judgment.candidateHandle);
      if (binding === undefined) invalidInput("ACTIVE_BINDING_MISSING", record.referentHandle, judgment.candidateHandle);
      const activeBinding = binding!;
      const nodes = activeBinding.referentHandles.map(referentNode);
      const receipt = receiptForBinding(activeBinding, originals, `active:${record.referentHandle}:${judgment.candidateHandle}`);
      if (receipt) nodes.push(priorNode(receipt.key));
      if (!nodes.length || new Set(nodes.map(find)).size !== 1)
        invalid("ACTIVE_ENDPOINT_BROKEN", record.referentHandle, judgment.candidateHandle);
      const subject = find(referentNode(record.referentHandle));
      const candidate = find(nodes[0]!);
      if (judgment.relationship === "same_object" && subject !== candidate)
        invalid("ACTIVE_SAME_CONFLICT", record.referentHandle, judgment.candidateHandle);
      if (judgment.relationship === "different_objects" && subject === candidate)
        invalid("ACTIVE_DIFFERENT_CONFLICT", record.referentHandle, judgment.candidateHandle);
    }
  }
  const differences: Array<{ left: string; right: string; rationale: string }> = [];
  for (const record of comparisons) {
    const bindings = new Map(record.candidateBindings.map((binding) => [binding.candidateHandle, binding]));
    for (const judgment of record.comparisons) {
      if (judgment.relationship !== "different_objects") continue;
      const binding = bindings.get(judgment.candidateHandle)!;
      for (const handle of binding.referentHandles)
        differences.push({ left: record.referentHandle, right: handle, rationale: judgment.rationale });
      const receipt = receiptForBinding(binding, originals, `difference:${record.referentHandle}:${judgment.candidateHandle}`);
      if (receipt) differences.push({ left: record.referentHandle, right: `prior:${receipt.key}`, rationale: judgment.rationale });
    }
  }
  const untouched = input.groups.filter((group) => !scope.oldGroups.includes(group));
  return {
    groups: untouched.concat([...groupByClass.values()]).sort((a, b) =>
      sourceOrder(a.members[0]!.item.handle) - sourceOrder(b.members[0]!.item.handle) ||
      a.members[0]!.item.handle.localeCompare(b.members[0]!.item.handle)),
    comparisons,
    distinct: differences,
    revisionRoutedReferentHandles: [...affected],
  };
}
