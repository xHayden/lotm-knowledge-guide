/**
 * Read-only extraction-proposals view of the private decision trail
 * (`audit:trail --proposals`): what each extraction pass of one chapter
 * proposed, from the recorded `coverage_work_completed` checkpoints. No model
 * calls, no database. Evidence quotes are withheld (block id and quote hash
 * only); a referent or coverage gap keeps its short detector span.
 */
import { createHash } from "node:crypto";
import { openTrailStore } from "@lotm/llm/trail-store";
import { z } from "zod";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export type TrailProposalRecord = {
  sequence: number;
  type: string;
  ingestionRunId: string | null;
  payload: unknown;
};

const proposalProtocols = ["entity_inventory", "entity_recall", "observations", "relationships_details",
  "claim_recall", "targeted_gleaning"] as const;

const registryEntrySchema = z.object({ ref: z.string(), preferredName: z.string(), kind: z.string().optional() })
  .passthrough();
const gapResolutionSchema = z.object({ gapId: z.string(), disposition: z.string(), rationale: z.string().optional() })
  .passthrough();
const gapSchema = z.object({ gapId: z.string(), blockId: z.string().optional(), exactText: z.string().optional(),
  kind: z.string().optional(), required: z.boolean().optional() }).passthrough();
const claimBase = { candidateId: z.string(), blockId: z.string().optional(), evidenceQuote: z.string().optional(),
  readerText: z.string().optional(), epistemicStatus: z.string().optional() };
const coveragePayloadSchema = z.object({
  item: z.object({
    protocol: z.string(), windowIndex: z.number(), cacheHit: z.boolean().optional(),
    candidateCount: z.number().optional(), acceptedCount: z.number().optional(),
    targetBlockIds: z.array(z.string()).default([]),
    auditPayload: z.object({ referentGaps: z.array(gapSchema).optional(),
      gapResolutions: z.array(gapResolutionSchema).optional() }).passthrough().nullable().optional(),
  }).passthrough(),
  request: z.object({ currentChapterRegistry: z.array(registryEntrySchema).optional(),
    coverageGaps: z.array(gapSchema).optional() }).passthrough().nullable().optional(),
  output: z.object({
    entities: z.array(z.object({ candidateId: z.string(), ref: z.string(), preferredName: z.string(),
      kind: z.string().optional(), nameKind: z.string().optional(), blockId: z.string().optional(),
      evidenceQuote: z.string().optional() }).passthrough()).optional(),
    aliases: z.array(z.object({ candidateId: z.string(), entityRef: z.string(), name: z.string(),
      nameKind: z.string().optional(), blockId: z.string().optional(), evidenceQuote: z.string().optional() })
      .passthrough()).optional(),
    observations: z.array(z.object({ ...claimBase, entityRef: z.string() }).passthrough()).optional(),
    relationships: z.array(z.object({ ...claimBase, subjectRef: z.string(), predicate: z.string(),
      objectRef: z.string() }).passthrough()).optional(),
    details: z.array(z.object({ ...claimBase, subjectRef: z.string(), detailKind: z.string(),
      relatedRef: z.string().nullable().optional() }).passthrough()).optional(),
    gapResolutions: z.array(gapResolutionSchema).optional(),
  }).passthrough().nullable().optional(),
}).passthrough();
const reviewInputSchema = z.object({ registry: z.array(registryEntrySchema) }).passthrough();

const quoteHash = (quote: string | undefined) => quote === undefined ? null : sha256(quote);

/**
 * The claim passes bind to resolved refs; the chapter's component-review input
 * records the same registry with resolved refs. Its packet handle
 * (`current:N`) is the same position in the claim request's registry, used
 * only when every position carries the same name and kind.
 */
function registryIndex(resolved: readonly z.infer<typeof registryEntrySchema>[] | null,
  requested: readonly z.infer<typeof registryEntrySchema>[] | null) {
  const aligned = resolved !== null && requested !== null && resolved.length === requested.length &&
    resolved.every((entry, index) => entry.preferredName === requested[index]!.preferredName &&
      entry.kind === requested[index]!.kind);
  const byRef = new Map((resolved ?? []).map((entry, index) => [entry.ref, {
    name: entry.preferredName, kind: entry.kind ?? null, handle: aligned ? requested![index]!.ref : null,
  }]));
  return { byRef, handles: resolved === null ? "registry_not_recorded" : aligned ? "aligned" : "not_aligned" };
}

function joinGaps(gaps: readonly z.infer<typeof gapSchema>[], resolutions: readonly z.infer<typeof gapResolutionSchema>[]) {
  const byId = new Map(resolutions.map((resolution) => [resolution.gapId, resolution]));
  const gapIds = new Set(gaps.map((gap) => gap.gapId));
  return {
    gaps: gaps.map((gap) => ({ gapId: gap.gapId, blockId: gap.blockId ?? null, text: gap.exactText ?? null,
      ...(gap.kind !== undefined ? { kind: gap.kind, required: gap.required ?? null } : {}),
      disposition: byId.get(gap.gapId)?.disposition ?? null, rationale: byId.get(gap.gapId)?.rationale ?? null })),
    resolutionsWithoutGap: resolutions.filter((resolution) => !gapIds.has(resolution.gapId)).map((r) => r.gapId),
  };
}

export function projectExtractionProposals(input: { sessionId: string; chapter: number;
  records: readonly TrailProposalRecord[]; missingPayloads?: readonly number[] }) {
  const runs = new Map<string, TrailProposalRecord[]>();
  for (const record of [...input.records].sort((a, b) => a.sequence - b.sequence)) {
    const key = record.ingestionRunId ?? "unscoped";
    runs.set(key, [...(runs.get(key) ?? []), record]);
  }
  const unparsed: number[] = [];
  const projected = [...runs].flatMap(([ingestionRunId, records]) => {
    const coverage = records.filter((record) => record.type === "coverage_work_completed").flatMap((record) => {
      const parsed = coveragePayloadSchema.safeParse(record.payload);
      if (!parsed.success) unparsed.push(record.sequence);
      return parsed.success && (proposalProtocols as readonly string[]).includes(parsed.data.item.protocol)
        ? [{ sequence: record.sequence, ...parsed.data }] : [];
    });
    if (coverage.length === 0) return [];
    const review = records.filter((record) => record.type === "component_review_input")
      .map((record) => reviewInputSchema.safeParse(record.payload)).filter((parsed) => parsed.success).at(-1);
    const requested = coverage.find((entry) => entry.request?.currentChapterRegistry?.length)
      ?.request?.currentChapterRegistry ?? null;
    const registry = registryIndex(review?.data.registry ?? null, requested);
    const bound = (ref: string | null | undefined) => ref === null || ref === undefined ? null
      : { ref, ...(registry.byRef.get(ref) ?? { name: null, kind: null, handle: null }) };
    const unregistered = new Set<string>();
    const note = (ref: string | null | undefined) => {
      if (ref && registry.handles !== "registry_not_recorded" && !registry.byRef.has(ref)) unregistered.add(ref);
      return bound(ref);
    };
    const passes = coverage.map(({ sequence, item, request, output }) => {
      const claims = [
        ...(output?.observations ?? []).map((claim) => ({ kind: "observation", candidateId: claim.candidateId,
          owner: note(claim.entityRef), predicate: null, other: null, claim })),
        ...(output?.relationships ?? []).map((claim) => ({ kind: "relationship", candidateId: claim.candidateId,
          owner: note(claim.subjectRef), predicate: claim.predicate, other: note(claim.objectRef), claim })),
        ...(output?.details ?? []).map((claim) => ({ kind: "structured_detail", candidateId: claim.candidateId,
          owner: note(claim.subjectRef), predicate: claim.detailKind, other: note(claim.relatedRef), claim })),
      ].map(({ claim, ...binding }) => ({ ...binding, readerText: claim.readerText ?? null,
        epistemicStatus: claim.epistemicStatus ?? null, blockId: claim.blockId ?? null,
        quoteSha256: quoteHash(claim.evidenceQuote) }));
      const referentGaps = item.auditPayload?.referentGaps
        ? joinGaps(item.auditPayload.referentGaps, item.auditPayload.gapResolutions ?? []) : null;
      const coverageGaps = request?.coverageGaps
        ? joinGaps(request.coverageGaps, output?.gapResolutions ?? []) : null;
      return {
        sequence, protocol: item.protocol, window: item.windowIndex, cacheHit: item.cacheHit ?? null,
        candidateCount: item.candidateCount ?? null, acceptedCount: item.acceptedCount ?? null,
        targetBlocks: item.targetBlockIds.length
          ? { first: item.targetBlockIds[0], last: item.targetBlockIds.at(-1), count: item.targetBlockIds.length } : null,
        ...(output?.entities ? { entities: output.entities.map((entity) => ({ candidateId: entity.candidateId,
          ref: entity.ref, name: entity.preferredName, kind: entity.kind ?? null, nameKind: entity.nameKind ?? null,
          blockId: entity.blockId ?? null, quoteSha256: quoteHash(entity.evidenceQuote) })) } : {}),
        ...(output?.aliases?.length ? { aliases: output.aliases.map((alias) => ({ candidateId: alias.candidateId,
          entityRef: alias.entityRef, name: alias.name, nameKind: alias.nameKind ?? null,
          blockId: alias.blockId ?? null, quoteSha256: quoteHash(alias.evidenceQuote) })) } : {}),
        ...(referentGaps ? { referentGaps } : {}),
        ...(coverageGaps ? { coverageGaps } : {}),
        ...(item.protocol !== "entity_inventory" && item.protocol !== "entity_recall" ? { claims } : {}),
      };
    });
    return [{ ingestionRunId: ingestionRunId === "unscoped" ? null : ingestionRunId,
      registry: { refs: registry.byRef.size, packetHandles: registry.handles,
        unregisteredRefs: [...unregistered].sort() },
      passes }];
  });
  return {
    sessionId: input.sessionId,
    chapter: input.chapter,
    coverage: {
      source: "coverage_work_completed checkpoints: each pass's output after wire normalization, " +
        "reference remapping and deterministic support filtering; raw model bytes are the request/response records",
      bindings: "claim refs are named from the chapter's component_review_input registry; a packet handle is " +
        "shown only when that registry aligns position by position with the claim request's registry",
      sourceText: "evidence quotes withheld (block id and SHA-256 only); gap text is the detector's span",
      unparsedCheckpoints: unparsed,
      missingPayloads: input.missingPayloads ?? [],
    },
    runs: projected,
  };
}

/** Read one session's chapter checkpoints through the trail accessor (loose or packed). */
export function readExtractionProposals(input: { trailDirectory: string; session: string; chapter: number }) {
  const trail = openTrailStore(input.trailDirectory);
  try {
    const matches = trail.listSessions().filter((id) => id === input.session || id.startsWith(input.session));
    if (matches.length !== 1)
      throw new Error(matches.length ? "AUDIT_PROPOSALS_SESSION_AMBIGUOUS" : "AUDIT_PROPOSALS_SESSION_NOT_FOUND");
    const sessionId = matches[0]!;
    const records: TrailProposalRecord[] = [];
    const missingPayloads: number[] = [];
    for (const { bytes } of trail.readSessionRecords(sessionId)) {
      const record = JSON.parse(bytes.toString("utf8")) as { sequence: number; type: string;
        context?: { chapter?: number; ingestionRunId?: string }; payload?: { hash: string } };
      if (record.context?.chapter !== input.chapter || !record.payload ||
        !["coverage_work_completed", "component_review_input"].includes(record.type)) continue;
      const blob = trail.readBlob(record.payload.hash);
      if (!blob) {
        missingPayloads.push(record.sequence);
        continue;
      }
      records.push({ sequence: record.sequence, type: record.type,
        ingestionRunId: record.context.ingestionRunId ?? null, payload: JSON.parse(blob.toString("utf8")) });
    }
    return projectExtractionProposals({ sessionId, chapter: input.chapter, records, missingPayloads });
  } finally {
    trail.close();
  }
}
