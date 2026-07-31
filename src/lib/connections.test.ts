import type {
  ReaderRelationship,
  ReaderStructuredConnection,
} from "@lotm/db";
import { describe, expect, it } from "vitest";
import {
  buildReaderConnectionGraphEdges,
  buildReaderConnections,
} from "./connections";

function relationship(
  overrides: Partial<ReaderRelationship> & {
    id: string;
    name: string;
  },
): ReaderRelationship {
  return {
    id: overrides.id,
    chapter: overrides.chapter ?? 2,
    sequence: overrides.sequence ?? 0,
    text: overrides.text ?? `${overrides.name} is connected to the subject.`,
    quote: overrides.quote ?? null,
    sourceParagraph: overrides.sourceParagraph ?? 1,
    importance: overrides.importance ?? "context",
    status: overrides.status ?? "observed",
    predicate: overrides.predicate ?? "connected_to",
    direction: overrides.direction ?? "outgoing",
    relevance: overrides.relevance ?? 2,
    relatedTopic: {
      entityId: overrides.relatedTopic?.entityId ?? `entity-${overrides.id}`,
      slug: overrides.relatedTopic?.slug ?? `topic-${overrides.id}`,
      name: overrides.name,
      firstKnownChapter:
        overrides.relatedTopic?.firstKnownChapter ?? 1,
      kind: overrides.relatedTopic?.kind,
    },
  };
}

function structuredConnection(
  overrides: Partial<ReaderStructuredConnection> & {
    id: string;
    name: string;
  },
): ReaderStructuredConnection {
  return {
    id: overrides.id,
    chapter: overrides.chapter ?? 2,
    sequence: overrides.sequence ?? 0,
    text:
      overrides.text ??
      `${overrides.name} is used in a structured procedure.`,
    quote: overrides.quote ?? null,
    sourceParagraph: overrides.sourceParagraph ?? 1,
    importance: overrides.importance ?? "notable",
    status: overrides.status ?? "observed",
    kind: overrides.kind ?? "ritual_step",
    position: overrides.position ?? 1,
    amount: overrides.amount ?? null,
    unit: overrides.unit ?? null,
    direction: overrides.direction ?? "outgoing",
    relevance: overrides.relevance ?? 4,
    relatedTopic: {
      entityId:
        overrides.relatedTopic?.entityId ?? `entity-${overrides.id}`,
      slug: overrides.relatedTopic?.slug ?? `topic-${overrides.id}`,
      name: overrides.name,
      firstKnownChapter:
        overrides.relatedTopic?.firstKnownChapter ?? 1,
      kind: overrides.relatedTopic?.kind,
    },
  };
}

describe("reader connections", () => {
  it("uses typed structured endpoints as connections in either direction", () => {
    const invocation = structuredConnection({
      id: "fourth-step",
      name: "Luck enhancement ritual",
      direction: "incoming",
      position: 4,
      text:
        "The fourth step of the Luck enhancement ritual invokes the Celestial Worthy.",
    });

    expect(
      buildReaderConnections([], {
        structuredConnections: [invocation],
      }),
    ).toMatchObject([
      {
        relatedTopic: { name: "Luck enhancement ritual" },
        facts: [
          {
            id: "fourth-step",
            predicate: "ritual_step",
            source: "structured_detail",
            chapter: 2,
          },
        ],
      },
    ]);
  });

  it("preserves absolute direction when projecting article-relative facts", () => {
    const outgoing = relationship({
      id: "outgoing",
      name: "Target",
      direction: "outgoing",
      predicate: "observes",
      relatedTopic: {
        entityId: "target",
        slug: "target",
        name: "Target",
        firstKnownChapter: 1,
      },
    });
    const incoming = relationship({
      id: "incoming",
      name: "Source",
      direction: "incoming",
      predicate: "protects",
      relatedTopic: {
        entityId: "source",
        slug: "source",
        name: "Source",
        firstKnownChapter: 1,
      },
    });

    expect(
      buildReaderConnectionGraphEdges("subject", [outgoing, incoming]),
    ).toEqual([
      {
        source: "subject",
        target: "target",
        predicate: "observes",
      },
      {
        source: "source",
        target: "subject",
        predicate: "protects",
      },
    ]);
  });

  it("keeps opposite directions as distinct connection facts", () => {
    const relatedTopic = {
      entityId: "other",
      slug: "other",
      name: "Other",
      firstKnownChapter: 1,
    };
    const connections = buildReaderConnections([
      relationship({
        id: "outgoing",
        name: "Other",
        direction: "outgoing",
        predicate: "observes",
        relatedTopic,
      }),
      relationship({
        id: "incoming",
        name: "Other",
        direction: "incoming",
        predicate: "observed_by",
        relatedTopic,
      }),
    ]);

    expect(
      connections[0]?.facts
        .map((fact) => fact.direction)
        .sort(),
    ).toEqual(["incoming", "outgoing"]);
  });

  it("groups one destination while preserving durable relationship kinds", () => {
    const connections = buildReaderConnections([
      relationship({
        id: "weak",
        name: "Melissa",
        relatedTopic: {
          entityId: "melissa",
          slug: "melissa",
          name: "Melissa",
          firstKnownChapter: 1,
        },
        text: "Melissa saw Klein open a pocket watch.",
        relevance: 2,
      }),
      relationship({
        id: "strong",
        name: "Melissa",
        relatedTopic: {
          entityId: "melissa",
          slug: "melissa",
          name: "Melissa",
          firstKnownChapter: 1,
        },
        text: "Melissa is Klein Moretti's younger sister.",
        importance: "critical",
        predicate: "is_sister_of",
        relevance: 8,
      }),
      relationship({
        id: "other",
        name: "Loen Kingdom",
        relevance: 4,
      }),
    ]);

    expect(connections.map((connection) => connection.relatedTopic.name)).toEqual([
      "Melissa",
      "Loen Kingdom",
    ]);
    expect(connections[0]?.facts.map((fact) => fact.id)).toEqual([
      "strong",
      "weak",
    ]);
  });

  it("deduplicates identity-linked routes by canonical entity ID", () => {
    const connections = buildReaderConnections([
      relationship({
        id: "brass",
        name: "Brass revolver",
        relatedTopic: {
          entityId: "canonical",
          slug: "brass-revolver",
          name: "Brass revolver",
          firstKnownChapter: 1,
        },
      }),
      relationship({
        id: "revolver",
        name: "Brass revolver",
        relevance: 5,
        relatedTopic: {
          entityId: "canonical",
          slug: "revolver",
          name: "Brass revolver",
          firstKnownChapter: 1,
        },
      }),
    ]);

    expect(connections).toHaveLength(1);
    expect(connections[0]?.facts[0]?.id).toBe("revolver");
  });

  it("keeps distinct homonyms as distinct destinations", () => {
    const connections = buildReaderConnections([
      relationship({
        id: "first-mara",
        name: "Mara",
        relatedTopic: {
          entityId: "mara-1",
          slug: "mara-1",
          name: "Mara",
          firstKnownChapter: 1,
        },
      }),
      relationship({
        id: "second-mara",
        name: "Mara",
        relatedTopic: {
          entityId: "mara-2",
          slug: "mara-2",
          name: "Mara",
          firstKnownChapter: 2,
        },
      }),
    ]);

    expect(connections).toHaveLength(2);
    expect(
      connections.map((connection) => connection.relatedTopic.entityId),
    ).toEqual(["mara-1", "mara-2"]);
  });

  it("keeps identity bookkeeping out of article navigation", () => {
    expect(
      buildReaderConnections([
        relationship({
          id: "identity",
          name: "God of Craftsmanship",
          predicate: "same_identity_as",
          status: "confirmed",
        }),
      ]),
    ).toEqual([]);
  });

  it("keeps uncertain identity as a visible connection", () => {
    expect(
      buildReaderConnections([
        relationship({
          id: "suspected-identity",
          name: "The masked visitor",
          predicate: "same_identity_as",
          status: "deduced",
        }),
      ]),
    ).toHaveLength(1);
  });

  it("does not invent a connection from article prose when no typed edge exists", () => {
    const klein = relationship({
      id: "placeholder",
      name: "Klein Moretti",
    }).relatedTopic;
    const legacyNarrativeInputs = {
      structuredConnections: [],
      mentionedTopics: [klein],
      articleTexts: [
        "Benson is the elder brother of Klein Moretti.",
      ],
    };
    expect(
      buildReaderConnections([], legacyNarrativeInputs),
    ).toEqual([]);
  });
});
