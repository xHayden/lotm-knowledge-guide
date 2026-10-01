import {
  createDatabase, entityDigests, getEntityPage, getMentionedReaderTopics,
  loadEntityDesignationNames, normalizeReaderTopicKey, isIdentityPredicate,
  isDescriptorDesignation, resolveReaderScope,
  type Database,
} from "@lotm/db";
import { and, desc, eq, lte } from "drizzle-orm";
import { buildReaderArticle } from "../../../../src/lib/article";
import { buildProseSegments } from "../../../../src/lib/prose-links";
import type { IngestionConfig } from "../config";
import type { JevCorpus, loadJevChapterTrace } from "./jev-corpus";
import type { JevPacket } from "./jev-packets";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function array(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export function buildJevTracePackets(corpus: JevCorpus, trace: Awaited<ReturnType<typeof loadJevChapterTrace>>, entityIds: string[]): JevPacket[] {
  return trace.resolutions.filter((r) => r.selectedEntityId && entityIds.includes(r.selectedEntityId)).map((r) => {
    const reviewWork = trace.work.find((w) => w.ingestionRunId === r.ingestionRunId && w.protocol === "semantic_validation");
    const review = object(reviewWork?.auditPayload?.identityReview);
    const events = array(review.toolTrace);
    const comparisonEvents: Array<Record<string, unknown> & { eventIndex: number }> = events.flatMap((event, eventIndex) =>
      event.toolName === "identity_comparison_decision" ? [{ eventIndex, ...event }] : []);
    const referents = [
      ...events.flatMap((e) => array(object(e.result).referents)),
      ...comparisonEvents.map((e): Record<string, unknown> => {
        const current = object(object(e.arguments).currentReferent);
        return { ...current, exactEvidence: { blockId: current.blockId, evidenceQuote: current.evidenceQuote } };
      }),
    ].filter((ref) => {
      const span = object(ref.exactEvidence);
      return span.blockId === r.blockId && span.evidenceQuote === r.evidenceQuote;
    });
    const handles = referents.map((x) => x.referentHandle);
    const relatedComparisons = comparisonEvents.filter((event) => {
      const args = object(event.arguments);
      if (handles.includes(object(args.currentReferent).referentHandle)) return true;
      const compared = array(object(event.result).comparisons).map((c) => c.candidateHandle);
      return array(args.candidateBindings).some((binding) =>
        compared.includes(binding.candidateHandle) && Array.isArray(binding.referentHandles)
          && binding.referentHandles.some((handle) => handles.includes(handle)));
    });
    // A later focused review can revise an earlier referent. Join only by the
    // owner's explicit affected handles, never by a shared designation/name.
    const reconsiderationEvents = events.flatMap((event, eventIndex) => {
      const routedHandles = object(event.result).revisionRoutedReferentHandles;
      return event.toolName === "identity_reconsideration_decision"
        && Array.isArray(routedHandles)
        && routedHandles.some((handle: unknown) => handles.includes(handle))
        ? [{ eventIndex, ...event }] : [];
    });
    const finalDecisions = array(review.decisions).filter((d) => handles.includes(d.referentHandle));
    const mentionBindings = array(review.mentionBindings).filter((binding) => handles.includes(binding.referentHandle));
    const componentStates = events.flatMap((event, eventIndex) => array(object(event.result).components)
      .filter((c) => array(c.members).some((m) => handles.includes(m.referentHandle)))
      .map((component) => ({ eventIndex, toolName: event.toolName, component })));
    const names = corpus.names.filter((n) => n.entityId === r.selectedEntityId && n.visibleFromChapter < trace.chapter);
    const selectedCard = object(r.candidateSet.find((c) => object(c).candidateHandle === r.selectedCandidateHandle));
    const matchedNames = names.filter((n) => n.displayName === selectedCard.matchedDesignation);
    const historyEvidence = [...new Map([...names.slice(0, 1), ...matchedNames].map((n) => [n.id, n])).values()].map((n) => {
      const e = corpus.evidence.find((e) => e.id === n.evidenceSpanId);
      const b = corpus.blocks.find((b) => b.id === e?.sourceBlockId);
      return { designation: n.displayName, chapter: n.visibleFromChapter, nameKind: n.nameKind, sourceBlock: b };
    });
    const entityId = r.selectedEntityId!;
    return {
      id: `trace-ch${trace.chapter}-${r.id}`, mode: "trace", chapter: trace.chapter, entityIds: [entityId],
      focus: "Find the earliest actually inspected decision that introduced or preserved a semantic error. Compare the resolver PROPOSAL, the final accepted partition, and published records separately. Joining a disguise's scene-local mention can be legitimate while claims about its distinct original bearer are not. Stored historical names are fallible context, not proof of identity."
        + (reconsiderationEvents.length ? " A comparison before identity reconsideration is provisional; inspect the separate reconsideration response and complete tool trace, then the final accepted assignment. Do not treat either proposal as the final partition." : ""),
      records: [{ id: r.id, type: "resolver_proposal", chapter: trace.chapter, entityIds: [entityId], text: `${r.proposedName}: ${r.decision} -> ${selectedCard.name ?? r.selectedEntityId}`, runId: r.ingestionRunId, data: { resolution: { ...r, candidateSet: undefined }, selectedCandidateCard: selectedCard } },
        ...finalDecisions.map((decision, i) => ({ id: `${reviewWork?.id}:decision:${i}`, type: "identity_review", chapter: trace.chapter, entityIds: [entityId], text: `${r.proposedName}: final identity assignment`, runId: r.ingestionRunId, data: { decision, componentStates } }))],
      context: { sourceBlocks: corpus.blocks.filter((b) => b.chapter === trace.chapter).map((b) => ({ id: b.id, blockId: b.blockId, text: b.text })),
        priorDesignationEvidence: historyEvidence, inspectedReferents: referents,
        ...(mentionBindings.length ? { mentionBindings } : {}),
        acceptanceEvents: events.filter((e) => e.toolName === "accept_identity_partition"),
        comparisonEvents: relatedComparisons,
        ...(reconsiderationEvents.length ? { reconsiderationEvents } : {}),
        candidateLookup: trace.tools.find((t) => t.id === r.candidateToolInvocationId),
        receipts: trace.receipts.filter((receipt) => receipt.entityId === entityId),
        publishedRecords: corpus.records.filter((p) => p.runId === r.ingestionRunId && p.entityIds.includes(entityId)),
      },
      limitations: [`Selected trace projection: the chosen card and prior lookup are included, not all ${r.candidateSet.length} current/prior candidate cards. Complete chapter payloads are in the adjacent trace file. Not a byte-exact replay of the original local-model request. Other tools are not claimed to have been inspected by Jev. IDs identify persistent entities; candidate handles alone are not identity.`,
        ...(reconsiderationEvents.length ? ["Reconsideration events are attached only by explicit affected referent handles at this source occurrence. Their complete recorded response and tool trace are included, but the dedicated prompt/packet is not; use audit:trail for exact request reconstruction. They are model proposals/evidence, not an independent correction or publication authority; use the final identity-review decision to see what was accepted."] : [])],
    };
  });
}

/** Observe the existing article/linker functions, without invoking lazy prose generation. */
export async function loadJevProjectionPackets(config: IngestionConfig, corpus: JevCorpus, entityIds: string[], chapter: number): Promise<JevPacket[]> {
  const { db, connection } = createDatabase(config.DATABASE_URL);
  try {
    return await db.transaction(async (tx) => {
      // Reader APIs accept Database although they only use query methods, not
      // its pool-only $client. Keep their reads on this enforced read-only tx.
      const readerDb = tx as unknown as Database;
      const scope = await resolveReaderScope(readerDb, config.BOOK_SLUG, chapter);
      if (!scope || scope.chapter !== chapter) throw new Error("JEV_PROJECTION_BOUNDARY_UNAVAILABLE");
      const packets: JevPacket[] = [];
      for (const entityId of entityIds) {
        const designation = corpus.names.find((n) => n.entityId === entityId && n.visibleFromChapter <= chapter);
        if (!designation) continue;
        const page = await getEntityPage(readerDb, scope, designation.slug);
        if (!page) continue;
        const article = buildReaderArticle(page);
        const [digest] = await tx.select().from(entityDigests).where(and(eq(entityDigests.entityId, page.topic.entityId), lte(entityDigests.asOfChapter, chapter))).orderBy(desc(entityDigests.asOfChapter)).limit(1);
        const texts = [article.lead, ...article.sections.flatMap((s) => s.facts.map((f) => f.text)), ...page.chapterUpdates.flatMap((g) => g.items.map((i) => i.text)), digest?.status, digest?.portrait].filter((t): t is string => !!t);
        const own = await loadEntityDesignationNames(readerDb, scope, [page.topic.entityId]);
        const selfNames = [page.topic.name, ...own.map((n) => n.name)];
        const selfKeys = new Set(selfNames.map(normalizeReaderTopicKey));
        const mentioned = await getMentionedReaderTopics(readerDb, scope, texts, page.topic.entityId);
        // Match src/pages/e/[slug].astro's current caller assembly. The linker
        // itself remains the production function; this audit has no UI authority.
        const canonical = [...new Map([
          ...page.relationships.filter((r) => !isIdentityPredicate(r.predicate)).map((r) => r.relatedTopic),
          ...page.structuredConnections.map((r) => r.relatedTopic), ...page.contextualMentions.map((r) => r.sourceTopic), ...mentioned,
        ].filter((t) => !selfKeys.has(normalizeReaderTopicKey(t.name))).map((t) => [normalizeReaderTopicKey(t.name), t])).values()];
        const byId = new Map(canonical.map((t) => [t.entityId, t]));
        const linkedNames = await loadEntityDesignationNames(readerDb, scope, [...byId.keys()]);
        const topics = [...canonical, ...linkedNames.flatMap((n) => {
          const base = byId.get(n.entityId);
          if (!base || isDescriptorDesignation(n.name, n.nameKind) || selfKeys.has(normalizeReaderTopicKey(n.name)) || normalizeReaderTopicKey(n.name) === normalizeReaderTopicKey(base.name)) return [];
          return [{ ...base, name: n.name }];
        })];
        const headings = new Map(canonical.map((t) => [t.entityId, t.name]));
        const records = [...new Set(texts)].flatMap((storedText, index) => {
          const segments = buildProseSegments(storedText, topics, selfNames,
            process.env.READER_CANONICAL_MENTIONS === "0" ? null : headings,
            process.env.READER_BOUND_MENTIONS_ONLY === "0");
          const renderedText = segments.map((s) => s.text).join("");
          if (storedText === renderedText) return [];
          return [{ id: `projection:${page.topic.entityId}:${chapter}:${index}`, type: "reader_projection", chapter, entityIds: [page.topic.entityId], text: renderedText, runId: null,
            data: { storedText, renderedText, segments: segments.map((s) => ({ text: s.text, linkedEntityId: s.topic?.entityId ?? null })) } }];
        });
        for (let offset = 0; offset < records.length; offset += 5) {
          const chunk = records.slice(offset, offset + 5);
          const linkedIds = new Set(chunk.flatMap((r) => r.data.segments.flatMap((s) => s.linkedEntityId ? [s.linkedEntityId] : [])));
          const designations = [...new Map(linkedNames.filter((n) => linkedIds.has(n.entityId)).map((n) => [`${n.entityId}:${n.name}:${n.nameKind}`, { entityId: n.entityId, name: n.name, nameKind: n.nameKind }])).values()];
          packets.push({ id: `projection-${entityId}-ch${chapter}-${offset}`, mode: "projection", chapter, entityIds: [page.topic.entityId],
            focus: "Compare storedText to renderedText. Determine whether each exact linked-name replacement preserves its referent and grammar, especially common roles such as doctor or Nighthawk. A current alias must not overwrite a common noun merely because the strings match.",
            records: chunk, context: { subject: page.topic, linkedDesignations: designations, headings: Object.fromEntries([...headings].filter(([id]) => linkedIds.has(id))), ownNames: [...new Set(selfNames)] },
            limitations: [`Read-only reproduction of the page's current linker inputs and production segmentation function. Unbound legacy mentions: ${process.env.READER_BOUND_MENTIONS_ONLY === "0"}; canonical mentions: ${process.env.READER_CANONICAL_MENTIONS !== "0"}. Only cached digests are read. No browser or original historical HTML capture. Missing surrounding source requires abstention about earlier identity causes.`] });
        }
      }
      return packets;
    }, { isolationLevel: "repeatable read", accessMode: "read only" });
  } finally { await connection.end(); }
}
