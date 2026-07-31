import {
  isIdentityPredicate,
  type ReaderRelationship,
  type ReaderStructuredConnection,
  type ReaderTopic,
} from "@lotm/db";

export interface ReaderConnectionFact {
  id: string;
  text: string;
  predicate: string;
  /**
   * Direction relative to the article topic. Preserve it through the reader
   * projection so graph and ledger renderers never have to infer semantics
   * from predicate wording.
   */
  direction: "outgoing" | "incoming";
  source: "relationship" | "structured_detail";
  chapter: number;
  relevance: number;
}

export interface ReaderConnection {
  relatedTopic: ReaderTopic;
  facts: ReaderConnectionFact[];
}

export interface ReaderConnectionGraphEdge {
  source: string;
  target: string;
  predicate: string;
}

const importanceWeight = {
  critical: 3,
  notable: 2,
  context: 1,
} as const;

function visibleTopicKey(topic: ReaderTopic) {
  // Reader repository identity resolution has already replaced every source
  // endpoint with its canonical entity ID. Display titles are not unique:
  // grouping by normalized text silently conflated true homonyms and made an
  // article connection disagree with the full graph.
  return topic.entityId;
}

interface ReaderConnectionEdge {
  id: string;
  text: string;
  predicate: string;
  chapter: number;
  importance: ReaderRelationship["importance"];
  status: ReaderRelationship["status"];
  relevance: number;
  direction: "outgoing" | "incoming";
  relatedTopic: ReaderTopic;
  source: "relationship" | "structured_detail";
}

function compareEdges(
  left: ReaderConnectionEdge,
  right: ReaderConnectionEdge,
) {
  return (
    right.relevance - left.relevance ||
    importanceWeight[right.importance] - importanceWeight[left.importance] ||
    right.chapter - left.chapter ||
    right.text.length - left.text.length ||
    left.id.localeCompare(right.id)
  );
}

function relationshipFamily(predicate: string) {
  const normalized = predicate.toLocaleLowerCase();
  if (
    /brother|sister|sibling|parent|child|family|spouse|husband|wife/u.test(
      normalized,
    )
  ) {
    return "kinship";
  }
  if (/instruct/u.test(normalized)) return "instruction";
  if (/observ/u.test(normalized)) return "observation";
  return normalized;
}

function durableWeight(edge: { predicate: string }) {
  const family = relationshipFamily(edge.predicate);
  if (family === "kinship") return 12;
  if (
    /member|belong|work|employ|live|locat|own|possess|create|found|worship|student|graduate|citizen|lead|serve/u.test(
      family,
    )
  ) {
    return 6;
  }
  return 0;
}

/**
 * Project article-relative facts back into absolute graph direction.
 * Direction is semantic data: callers must not assume the article topic is
 * always the source.
 */
export function buildReaderConnectionGraphEdges(
  topicEntityId: string,
  relationships: readonly ReaderRelationship[],
  structuredConnections: readonly ReaderStructuredConnection[] = [],
): ReaderConnectionGraphEdge[] {
  const candidates = [
    ...relationships.flatMap((relationship) =>
      isIdentityPredicate(relationship.predicate) &&
      relationship.status === "confirmed"
        ? []
        : [{
            predicate: relationship.predicate,
            direction: relationship.direction,
            relatedEntityId: relationship.relatedTopic.entityId,
          }],
    ),
    ...structuredConnections.map((connection) => ({
      predicate: connection.kind,
      direction: connection.direction,
      relatedEntityId: connection.relatedTopic.entityId,
    })),
  ];
  const seen = new Set<string>();
  const edges: ReaderConnectionGraphEdge[] = [];

  for (const candidate of candidates) {
    if (candidate.relatedEntityId === topicEntityId) continue;
    const source =
      candidate.direction === "outgoing"
        ? topicEntityId
        : candidate.relatedEntityId;
    const target =
      candidate.direction === "outgoing"
        ? candidate.relatedEntityId
        : topicEntityId;
    const key = `${source}\u0000${target}\u0000${candidate.predicate}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ source, target, predicate: candidate.predicate });
  }

  return edges;
}

/**
 * Compile typed, evidence-bearing endpoints into Wikipedia-style navigation.
 * One destination is rendered once, but distinct relationship families
 * survive; a newer incidental interaction cannot erase kinship.
 */
export function buildReaderConnections(
  relationships: readonly ReaderRelationship[],
  options: {
    structuredConnections?: readonly ReaderStructuredConnection[];
  } = {},
): ReaderConnection[] {
  const relationshipEdges: ReaderConnectionEdge[] =
    relationships.map((relationship) => ({
      id: relationship.id,
      text: relationship.text,
      predicate: relationship.predicate,
      chapter: relationship.chapter,
      importance: relationship.importance,
      status: relationship.status,
      relevance: relationship.relevance,
      direction: relationship.direction,
      relatedTopic: relationship.relatedTopic,
      source: "relationship",
    }));
  const structuredEdges: ReaderConnectionEdge[] = (
    options.structuredConnections ?? []
  ).map(
      (structuredConnection) => ({
        id: structuredConnection.id,
        text: structuredConnection.text,
        predicate: structuredConnection.kind,
        chapter: structuredConnection.chapter,
        importance: structuredConnection.importance,
        status: structuredConnection.status,
        relevance: structuredConnection.relevance,
        direction: structuredConnection.direction,
        relatedTopic: structuredConnection.relatedTopic,
        source: "structured_detail",
      }),
    );
  const edges: ReaderConnectionEdge[] = [
    ...relationshipEdges,
    ...structuredEdges,
  ];
  const grouped = new Map<string, ReaderConnectionEdge[]>();
  for (const edge of edges) {
    // A confirmed identity has already collapsed into one reader component
    // and is bookkeeping, not navigation. Uncertain identity must remain a
    // visible typed connection between the still-separate topics.
    if (
      isIdentityPredicate(edge.predicate) &&
      edge.status === "confirmed"
    ) {
      continue;
    }
    const key = visibleTopicKey(edge.relatedTopic);
    const candidates = grouped.get(key) ?? [];
    candidates.push(edge);
    grouped.set(key, candidates);
  }

  const topicsByKey = new Map<string, ReaderTopic>();
  for (const [key, candidates] of grouped) {
    const first = candidates[0];
    if (first) topicsByKey.set(key, first.relatedTopic);
  }

  const connections: Array<ReaderConnection & { score: number }> = [];
  for (const [key, relatedTopic] of topicsByKey) {
    const strongestByFamily = new Map<string, ReaderConnectionEdge>();
    for (const edge of grouped.get(key) ?? []) {
      // Opposite directions are separate semantic facts even when their
      // predicates belong to the same display family.
      const family = `${edge.direction}:${relationshipFamily(edge.predicate)}`;
      const existing = strongestByFamily.get(family);
      const score = durableWeight(edge) + edge.relevance;
      const existingScore = existing
        ? durableWeight(existing) + existing.relevance
        : Number.NEGATIVE_INFINITY;
      if (
        !existing ||
        score > existingScore ||
        (score === existingScore &&
          compareEdges(edge, existing) < 0)
      ) {
        strongestByFamily.set(family, edge);
      }
    }

    const facts: ReaderConnectionFact[] = [
      ...strongestByFamily.values(),
    ]
      .sort(
        (left, right) =>
          durableWeight(right) - durableWeight(left) ||
          compareEdges(left, right),
      )
      .map((edge): ReaderConnectionFact => ({
        id: edge.id,
        text: edge.text,
        predicate: edge.predicate,
        direction: edge.direction,
        source: edge.source,
        chapter: edge.chapter,
        relevance: edge.relevance,
      }));

    if (facts.length === 0) continue;

    const selectedFacts = facts.slice(0, 3);
    connections.push({
      relatedTopic,
      facts: selectedFacts,
      score: Math.max(
        ...selectedFacts.map(
          (fact) => durableWeight(fact) + fact.relevance,
        ),
      ),
    });
  }

  return connections
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.relatedTopic.name.localeCompare(right.relatedTopic.name),
    )
    .map(({ score: _score, ...connection }) => connection);
}
