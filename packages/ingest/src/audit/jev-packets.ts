import { createHash } from "node:crypto";
import type { AuditRecord, JevCorpus } from "./jev-corpus";

export const jevCategories = {
  object_identity_conflation: "Different physical objects, owners' possessions, or object instances are treated as one continuing entity without source evidence of continuity. A transfer of the SAME object is legitimate.",
  role_holder_capture: "A shared role, title, profession or collective membership is attached to one bearer and then captures another bearer or the whole group. A source-local title for the correctly identified bearer is legitimate.",
  persona_identity_conflation: "An impersonator, disguise, assumed identity, or title is confused with the real person imitated. Distinguish the person acting under a disguise from the distinct original bearer; a genuine adopted alias alone is legitimate.",
  missing_connection: "An explicit durable relationship in the supplied source is absent from the complete supplied relationship AND related structured-detail rows at this boundary. Mere co-occurrence or an episodic interaction does not require an edge. Partial context cannot prove absence across uninspected records.",
  prose_reference_corruption: "Reader-facing prose substitutes a named entity for a contextual common noun, profession or another referent, changing the meaning. Compare stored prose with rendered prose when available; otherwise do not claim a rendering-stage cause.",
  designation_fragmentation: "The source establishes one referent, but the corpus splits its spellings, translations, short/full names or continuing mentions across distinct entities. Similar names alone do not establish identity; historical language variants may be distinct.",
  formula_potion_sequence_conflation: "A formula/recipe, potion/product, Sequence/rank or pathway is conflated, has ingredients or quantities assigned to the wrong subject, or loses source-explicit recipe structure. Related concepts may be connected without being identical.",
} as const;

export interface JevPacket {
  id: string;
  mode: "entity_history" | "source_coverage" | "comparison" | "trace" | "projection" | "control" | "decision_experiment";
  chapter: number;
  entityIds: string[];
  focus: string;
  records: AuditRecord[];
  context: Record<string, unknown>;
  limitations: string[];
  evaluationQuestions?: Record<string, { type: "choice"; instructions: string; criteria: Record<string, string> }>;
}

export function hashAuditValue(value: unknown) {
  if (Array.isArray(value)) return hashAuditValues(value);
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** Same bytes as JSON.stringify(array), without a corpus-sized JS string. */
export function hashAuditValues(values: Iterable<unknown>) {
  const hash = createHash("sha256").update("[");
  let first = true;
  for (const value of values) {
    if (!first) hash.update(",");
    hash.update(JSON.stringify(value) ?? "null");
    first = false;
  }
  return hash.update("]").digest("hex");
}

/** Page oversized observational context losslessly, never pretend a page is complete. */
export function pageJevPacket(packet: JevPacket, maxBytes: number, measure = (p: JevPacket) => Buffer.byteLength(JSON.stringify(p))): JevPacket[] {
  if (measure(packet) <= maxBytes) return [packet];
  const parentHash = hashAuditValue(packet);
  const pages: JevPacket[] = [];
  const arrays = Object.entries(packet.context).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
    .sort((a, b) => Buffer.byteLength(JSON.stringify(a[1])) - Buffer.byteLength(JSON.stringify(b[1])));
  const scalars = Object.fromEntries(Object.entries(packet.context).filter(([, v]) => !Array.isArray(v)));
  const make = (records: AuditRecord[], context: Record<string, unknown>): JevPacket => ({ ...packet, id: `${packet.id}-page-${pages.length}`, records,
    context: { ...context, pagination: { parentPacketId: packet.id, parentPacketHash: parentHash, recordIds: records.map((r) => r.id) } },
    limitations: ["PARTIAL CONTEXT PAGE: all parent evidence is distributed across sibling pages, not available together here. Never certify a missing connection or global absence from this page. Positive defects require supplied evidence; otherwise abstain.", ...packet.limitations.map((l) => `Parent coverage only, NOT this page: ${l}`)] });
  const visit = (records: AuditRecord[]) => {
    let core: Record<string, unknown> = { ...scalars };
    // Keep room for source/context atoms. Split current records before context
    // can force a Cartesian product of all its independent array dimensions.
    if (measure(make(records, core)) > maxBytes / 2 && records.length > 1) {
      const middle = Math.ceil(records.length / 2);
      visit(records.slice(0, middle)); visit(records.slice(middle)); return;
    }
    const overflow: [string, unknown[]][] = [];
    for (const [key, values] of arrays) {
      const candidate = { ...core, [key]: values };
      if (measure(make(records, candidate)) <= maxBytes / 2) core = candidate;
      else overflow.push([key, values]);
    }
    let context = { ...core };
    let pending = false;
    const flush = () => { pages.push(make(records, context)); context = { ...core }; pending = false; };
    // Linear packing of remaining context, never every cross-combination.
    for (const [key, values] of overflow) for (const value of values) {
      const candidate = { ...context, [key]: [...(context[key] as unknown[] ?? []), value] };
      if (measure(make(records, candidate)) > maxBytes && pending) flush();
      context = { ...context, [key]: [...(context[key] as unknown[] ?? []), value] };
      pending = true;
      if (measure(make(records, context)) > maxBytes) flush(); // Explicit indivisible failure; never truncate.
    }
    if (pending || !overflow.some(([, values]) => values.length)) flush();
  };
  visit(packet.records);
  return pages;
}

export const readerReportSlugs = [
  "revolver-6941032b-422e002d", "dunn-smith-14d8288d-ea11770f",
  "qilangos-8606f6c1-a0f13b33", "fors-587e3a13-6e9f5dcf",
];

export function selectJevEntities(corpus: JevCorpus, options: {
  entities: string[]; queries: string[]; kinds: string[]; sample: number; reported: boolean;
}) {
  const slugs = new Set([...options.entities, ...(options.reported ? readerReportSlugs : [])]);
  const queries = [...options.queries, ...(options.reported ? ["Elvish", "Elfish"] : [])];
  const ids = new Set(corpus.names.filter((n) => slugs.has(n.slug) || slugs.has(n.entityId) || queries.some((q) => n.displayName.toLocaleLowerCase().includes(q.toLocaleLowerCase()))).map((n) => n.entityId));
  for (const slug of slugs) {
    if (!corpus.names.some((n) => n.slug === slug || n.entityId === slug)) throw new Error(`JEV_AUDIT_ENTITY_NOT_FOUND: ${slug}`);
  }
  for (const e of corpus.entities) if (options.kinds.includes(e.internalKindHint)) ids.add(e.id);
  // Stable hash ordering is a reproducible discovery sample, not semantic selection.
  const sample = [...corpus.entities].sort((a, b) => hashAuditValue(a.id).localeCompare(hashAuditValue(b.id))).slice(0, options.sample);
  for (const e of sample) ids.add(e.id);
  return [...ids].sort();
}

export function buildJevPackets(corpus: JevCorpus, selectedIds: string[], sourceChapters: number[] = []) {
  const evidence = new Map(corpus.evidence.map((e) => [e.id, e]));
  const blocks = new Map(corpus.blocks.map((b) => [b.id, b]));
  const byEntity = new Map<string, AuditRecord[]>();
  for (const r of corpus.records) for (const id of new Set(r.entityIds)) {
    const rows = byEntity.get(id) ?? []; rows.push(r); byEntity.set(id, rows);
  }
  function sourceFor(records: AuditRecord[], chapter: number) {
    const centers = records.flatMap((r) => {
      const e = r.evidenceId ? evidence.get(r.evidenceId) : undefined;
      const block = e ? blocks.get(e.sourceBlockId) : undefined;
      return block && block.chapter !== null && block.chapter <= chapter ? [block] : [];
    });
    return corpus.blocks.filter((b) => b.chapter !== null && b.chapter <= chapter && centers.some((c) => c.documentId === b.documentId && Math.abs(c.order - b.order) <= (c.chapter === chapter ? 2 : 1)))
      .map((b) => ({ id: b.id, blockId: b.blockId, chapter: b.chapter, text: b.text }));
  }
  function contextFor(current: AuditRecord[], prior: AuditRecord[], chapter: number) {
    const claimIds = new Set(current.flatMap((r) => Array.isArray(r.data.summaryClaimIds) ? r.data.summaryClaimIds as string[] : []));
    const citedClaims = corpus.records.filter((r) => r.chapter <= chapter && claimIds.has(r.id));
    const supplied = [...current, ...prior, ...citedClaims];
    const endpointIds = new Set(supplied.flatMap((r) => r.entityIds));
    const names = corpus.names.filter((n) => n.visibleFromChapter <= chapter && endpointIds.has(n.entityId));
    const uniqueNames = [...new Map(names.sort((a, b) => a.visibleFromChapter - b.visibleFromChapter).map((n) => [`${n.entityId}:${n.displayName}:${n.nameKind}`, { entityId: n.entityId, name: n.displayName, nameKind: n.nameKind, chapter: n.visibleFromChapter }])).values()];
    const suppliedIds = new Set(supplied.map((r) => r.id));
    return {
      entityNamesAtBoundary: uniqueNames,
      priorRecords: prior,
      citedClaims,
      sourceBlocks: sourceFor(supplied, chapter),
      evidence: supplied.flatMap((r) => {
        const e = r.evidenceId ? evidence.get(r.evidenceId) : undefined;
        const b = e ? blocks.get(e.sourceBlockId) : undefined;
        if (!e || !b) return [];
        const quote = [...b.text].slice(e.startCodePoint - b.startCodePoint, e.endCodePoint - b.startCodePoint).join("");
        if (!quote || createHash("sha256").update(quote).digest("hex") !== e.exactTextHash) throw new Error(`JEV_EVIDENCE_MISMATCH: ${e.id}`);
        return [{ recordId: r.id, evidenceId: e.id, blockId: b.blockId, sourceBlockId: b.id, chapter: b.chapter, quote }];
      }),
      // Administrative correction history is explicitly separate from story chronology.
      administrativeAdjudications: corpus.adjudications.filter((a) => suppliedIds.has(a.claimId) && a.action !== "publish"),
    };
  }
  const packets: JevPacket[] = [];
  for (const entityId of selectedIds) {
    const history = byEntity.get(entityId) ?? [];
    const chapters = [...new Set(history.map((r) => r.chapter))].sort((a, b) => a - b);
    for (const chapter of chapters) {
      const current = history.filter((r) => r.chapter === chapter);
      const prior = history.filter((r) => r.chapter < chapter);
      // Old identity evidence + recent continuity, with omission counts disclosed.
      const priorSelected = [...new Map([...prior.slice(0, 4), ...prior.slice(-6)].map((r) => [r.id, r])).values()];
      for (let offset = 0; offset < current.length; offset += 10) {
        const records = current.slice(offset, offset + 10);
        packets.push({
          id: `entity-${entityId}-ch${chapter}-${offset}`, mode: "entity_history", chapter,
          entityIds: [entityId], focus: "Assess only new records at this chapter against source evidence. Earlier records are context, not trusted truth. Track when a defect first becomes visible.",
          records, context: { ...contextFor(records, priorSelected, chapter), connectionsAtBoundary: history.filter((r) => r.chapter <= chapter && (r.type === "relationship" || r.type === "structured_detail")).map((r) => ({ id: r.id, chapter: r.chapter, entityIds: r.entityIds, text: r.text, predicate: r.data.predicate ?? r.data.detailKind })) },
          limitations: [`Prior context includes ${priorSelected.length}/${prior.length} records; this cannot prove the global first cause.`, `Current chapter chunk includes ${records.length}/${current.length} records. All stored connections for this entity through this chapter are included.`, "No uninspected source, original resolver request, or model trace may be inferred. Published rows can be erroneous; source text controls meaning. Administrative retractions are not story-time events."],
        });
      }
    }
  }
  for (const chapter of [...new Set(sourceChapters)].sort((a, b) => a - b)) {
    if (chapter < 1 || chapter > corpus.book.chapter) throw new Error("JEV_SOURCE_CHAPTER_OUTSIDE_BOUNDARY");
    const chapterBlocks = corpus.blocks.filter((b) => b.chapter === chapter);
    for (let offset = 0; offset < chapterBlocks.length; offset += 5) {
      const targets = chapterBlocks.slice(offset, offset + 5);
      const blockIds = new Set(targets.map((b) => b.id));
      const records = corpus.records.filter((r) => r.chapter <= chapter && r.evidenceId && blockIds.has(evidence.get(r.evidenceId)?.sourceBlockId ?? ""));
      const windowText = chapterBlocks.slice(Math.max(0, offset - 2), offset + 7).map((b) => b.text).join("\n").normalize("NFKC").toLocaleLowerCase();
      // Lexical matching only retrieves possible endpoints; Jev judges reference.
      const endpointNames = corpus.names.filter((n) => n.visibleFromChapter <= chapter && windowText.includes(n.displayName.normalize("NFKC").toLocaleLowerCase()));
      const endpointIds = new Set([...records.flatMap((r) => r.entityIds), ...endpointNames.map((n) => n.entityId)]);
      const priorConnections = corpus.records.filter((r) => r.chapter < chapter && r.entityIds.length > 1 && r.entityIds.every((id) => endpointIds.has(id)) && (r.type === "relationship" || r.type === "structured_detail"));
      packets.push({ id: `source-ch${chapter}-${offset}`, mode: "source_coverage", chapter,
        entityIds: [...new Set(records.flatMap((r) => r.entityIds))], focus: "Audit the target source blocks for omitted entities, explicit durable connections, and facts. Check both edge stores. A source omission can exist even when there are zero extracted records.", records,
        context: { ...contextFor(records, [], chapter), targetSourceBlocks: targets, adjacentSourceBlocks: chapterBlocks.slice(Math.max(0, offset - 2), offset + 7), chapterConnections: corpus.records.filter((r) => r.chapter === chapter && (r.type === "relationship" || r.type === "structured_detail")),
          priorConnections, retrievedEndpointNames: endpointNames.map((n) => ({ entityId: n.entityId, name: n.displayName })) },
        limitations: ["All same-chapter connections plus earlier connections between source-name-retrieved/current-record endpoints are supplied. Lexical retrieval is not identity; unmatched earlier endpoints still require investigation. A relation already present earlier is not missing. No original proposal or rejection trace is included."],
      });
    }
  }
  return packets;
}

export function buildJevComparison(corpus: JevCorpus, ids: string[], chapter: number): JevPacket {
  const packets = buildJevPackets(corpus, ids).filter((p) => p.chapter <= chapter);
  const records = [...new Map(packets.flatMap((p) => p.records).map((r) => [r.id, r])).values()];
  return { id: `comparison-${hashAuditValue(ids).slice(0, 12)}-ch${chapter}`, mode: "comparison", chapter, entityIds: ids,
    focus: "Compare these distinct entity histories. Decide whether source evidence establishes one referent or a genuine distinction. Similar spelling is only a retrieval cue, never proof. Preserve uncertainty about ancient versus modern variants.", records,
    context: { histories: packets.map((p) => ({ chapter: p.chapter, entityIds: p.entityIds, context: p.context })) },
    limitations: ["Pair/group selected for human-requested comparison, not evidence of equivalence. Only inspected histories can support a conclusion."] };
}
