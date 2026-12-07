import { describe, expect, it } from "vitest";
import {
  isIdentityPredicate,
  type ReaderContextualMention,
  type ReaderEntityPage,
  type ReaderObservation,
  type ReaderRelationship,
  type ReaderStructuredConnection,
} from "@lotm/db";
import {
  buildReaderArticle,
  buildReaderChapterTimeline,
  connectionRecordEnabled,
  mechanicalFactDedupeEnabled,
} from "./article";

const fact = (
  id: string,
  text: string,
  importance: ReaderObservation["importance"] = "notable",
  chapter = 1,
): ReaderObservation => ({
  id,
  chapter,
  sequence: Number(id.replace(/\D/g, "")) || 0,
  text,
  quote: null,
  sourceParagraph: 1,
  importance,
  status: "observed",
});

function personPage(observations: ReaderObservation[]): ReaderEntityPage {
  return {
    topic: {
      entityId: "klein",
      slug: "klein",
      name: "Oren Vale",
      firstKnownChapter: 1,
      kind: "person",
    },
    chapter: 3,
    overviewStatus: "generated",
    summary:
      "Klein Moretti is a history graduate living with his family in Tingen.",
    summaryHistory: [],
    summaryChapter: 3,
    keyPoints: [],
    aliases: [],
    observations,
    structuredDetails: [],
    structuredConnections: [],
    relationships: [],
    contextualMentions: [],
    chapterUpdates: [],
  };
}

describe("reader article curation", () => {
  it("keeps episodic person observations in chronology, not a fact-dump overview", () => {
    const article = buildReaderArticle(
      personPage([
        fact("1", "Klein Moretti feels a throbbing pain."),
        fact(
          "6",
          "Klein Moretti gathers strength before opening his eyes.",
        ),
        fact("2", "Klein Moretti opens a pocket watch."),
        fact("3", "Klein Moretti wipes blood from the desk."),
      ]),
    );

    expect(article.sections).toEqual([]);
    expect(article.chapterRecord[0]?.facts).toHaveLength(4);
  });

  it("keeps stable person sections and at most two critical current facts", () => {
    const article = buildReaderArticle(
      personPage([
        fact("1", "Klein Moretti graduated from Khoy University."),
        fact("2", "Klein Moretti has brown eyes and a thin build."),
        fact("3", "Klein Moretti suffers a severe wound.", "critical", 1),
        fact("4", "Klein Moretti faces a possible mystery.", "critical", 2),
        fact("5", "Klein Moretti encounters another crisis.", "critical", 3),
      ]),
    );

    expect(article.sections.map((section) => section.title)).toEqual([
      "Background",
      "Appearance",
      "Current circumstances",
    ]);
    expect(
      article.sections.find(
        (section) => section.title === "Current circumstances",
      )?.facts,
    ).toHaveLength(2);
  });

  it("uses validated facts as the chronology when an overview is unavailable", () => {
    const page = personPage([
      fact("1", "Klein Moretti graduated from Khoy University.", "notable", 1),
      fact("2", "Klein Moretti lives in Tingen.", "context", 2),
    ]);
    page.summary = null;
    page.summaryChapter = null;
    page.overviewStatus = "evidence_fallback";

    const article = buildReaderArticle(page);

    expect(buildReaderChapterTimeline(page, article)).toEqual([
      {
        chapter: 2,
        items: [
          {
            text: "Klein Moretti lives in Tingen.",
            claimIds: ["2"],
          },
        ],
      },
      {
        chapter: 1,
        items: [
          {
            text: "Klein Moretti graduated from Khoy University.",
            claimIds: ["1"],
          },
        ],
      },
    ]);
  });
});

describe("READER_FACT_DEDUPE_MECHANICAL", () => {
  const evidenced = (
    id: string,
    text: string,
    evidenceBlockId: string,
    evidenceStart: number,
    evidenceEnd: number,
    chapter = 1,
  ): ReaderObservation => ({
    ...fact(id, text, "notable", chapter),
    evidenceBlockId,
    evidenceStart,
    evidenceEnd,
  });
  const lampPage = (observations: ReaderObservation[]): ReaderEntityPage => ({
    ...personPage(observations),
    topic: {
      entityId: "lamp",
      slug: "lamp",
      name: "Harbor lamp",
      firstKnownChapter: 1,
      kind: "item",
    },
    summary: null,
    summaryChapter: null,
    overviewStatus: "evidence_fallback",
  });
  const recorded = (page: ReaderEntityPage, mechanicalFactDedupe?: boolean) =>
    buildReaderArticle(page, { mechanicalFactDedupe })
      .chapterRecord.flatMap((group) => group.facts.map((item) => item.id))
      .sort();
  const sectioned = (page: ReaderEntityPage, mechanicalFactDedupe?: boolean) =>
    buildReaderArticle(page, { mechanicalFactDedupe })
      .sections.flatMap((section) => section.facts.map((item) => item.id))
      .sort();

  it("is on unless set to 0", () => {
    expect(mechanicalFactDedupeEnabled({})).toBe(true);
    expect(mechanicalFactDedupeEnabled({ READER_FACT_DEDUPE_MECHANICAL: "1" })).toBe(true);
    expect(mechanicalFactDedupeEnabled({ READER_FACT_DEDUPE_MECHANICAL: "0" })).toBe(false);
  });

  it("keeps unrelated sentences that share common words in different paragraphs or chapters", () => {
    const page = lampPage([
      evidenced("1", "Oren Vale had just turned around on the quay.", "p1", 0, 40),
      evidenced("2", "Oren Vale had just turned nineteen.", "p7", 0, 30),
      evidenced("3", "Oren Vale lit the harbor lamp in the middle of the night.", "p2", 0, 50),
      evidenced("4", "Oren Vale arrived in the middle of the night.", "p9", 5, 45, 2),
    ]);

    expect(recorded(page)).toEqual(["1", "2", "3", "4"]);
    // The former filter hid the age and the arrival behind the earlier sentences.
    expect(recorded(page, false)).toEqual(["1", "3"]);
  });

  it("keeps different facts from different spans of one paragraph", () => {
    const page = lampPage([
      evidenced("1", "The first step of the tide rite is chanting the Copper Verse.", "p1", 0, 40),
      evidenced("2", "The second step of the tide rite is chanting the Orchard Verse.", "p1", 41, 80),
    ]);

    expect(recorded(page)).toEqual(["1", "2"]);
    // The first step is the lead; a section does not repeat it.
    expect(sectioned(page)).toEqual(["2"]);
    expect(recorded(page, false)).toEqual(["1"]);
    expect(sectioned(page, false)).toEqual([]);
  });

  it("collapses equal normalized wording wherever it is cited", () => {
    const page = lampPage([
      evidenced("1", "The harbor lamp is made of copper.", "p1", 0, 30),
      evidenced("2", "the Harbor Lamp is made of copper", "p8", 0, 30, 2),
      fact("3", "The harbor lamp is made of copper."),
    ]);

    expect(recorded(page)).toEqual(["1"]);
  });

  it("collapses a rewording of the same or an overlapping evidence span", () => {
    const page = lampPage([
      evidenced("1", "The harbor lamp hangs above the quay door.", "p1", 10, 50),
      evidenced("2", "The harbor lamp was hanging above the quay door.", "p1", 10, 50),
      evidenced("3", "Above the quay door hangs the harbor lamp.", "p1", 30, 70),
    ]);

    expect(recorded(page)).toEqual(["1"]);
    expect(sectioned(page)).toEqual([]);
  });

  it("keeps different facts drawn from one evidence span", () => {
    const page = lampPage([
      evidenced("1", "The harbor lamp hangs above the quay door.", "p1", 10, 50),
      evidenced("2", "The harbor lamp has a cracked glass window.", "p1", 10, 50),
    ]);

    expect(recorded(page)).toEqual(["1", "2"]);
  });

  it("compares a fact without a recorded span by wording only", () => {
    const page = lampPage([
      fact("1", "The harbor lamp hangs above the quay door."),
      fact("2", "The harbor lamp was hanging above the quay door."),
    ]);

    expect(recorded(page)).toEqual(["1", "2"]);
    expect(recorded(page, false)).toEqual(["1"]);
  });

  it("applies the same rule to Context rows", () => {
    const mention = (
      id: string,
      text: string,
      evidenceBlockId: string,
    ): ReaderContextualMention => ({
      ...evidenced(id, text, evidenceBlockId, 0, 40),
      kind: "observation",
      sourceClaimKind: "observation",
      sourceTopic: topic("oren", "Oren Vale"),
    });
    const page = lampPage([]);
    page.contextualMentions = [
      mention("1", "The Copper Verse is one of the four verses of the tide rite.", "p1"),
      mention("2", "The Orchard Verse is one of the four verses of the tide rite.", "p2"),
      mention("3", "The Copper Verse is one of four verses of the tide rite.", "p1"),
    ];
    const context = (mechanicalFactDedupe: boolean) =>
      buildReaderArticle(page, { mechanicalFactDedupe })
        .sections.find((section) => section.title === "Context")
        ?.facts.map((item) => item.id)
        .sort();

    expect(context(true)).toEqual(["1", "2"]);
    expect(context(false)).toEqual(["1"]);
  });
});

const topic = (entityId: string, name: string) => ({
  entityId,
  slug: entityId,
  name,
  firstKnownChapter: 1,
});

function relationship(
  id: string,
  text: string,
  chapter: number,
  overrides: Partial<ReaderRelationship> = {},
): ReaderRelationship {
  return {
    id,
    chapter,
    sequence: 1,
    text,
    quote: `quote ${id}`,
    sourceParagraph: 1,
    importance: "notable",
    status: "confirmed",
    predicate: "devoted_to",
    direction: "incoming",
    relatedTopic: topic("klein", "Oren Vale"),
    relevance: 5,
    ...overrides,
  };
}

function structuredConnection(
  id: string,
  text: string,
  chapter: number,
  overrides: Partial<ReaderStructuredConnection> = {},
): ReaderStructuredConnection {
  return {
    id,
    chapter,
    sequence: 1,
    text,
    quote: `quote ${id}`,
    sourceParagraph: 1,
    importance: "notable",
    status: "confirmed",
    kind: "other",
    position: null,
    amount: null,
    unit: null,
    direction: "incoming",
    relatedTopic: topic("klein", "Oren Vale"),
    relevance: 5,
    ...overrides,
  };
}

const contextMention = (
  id: string,
  text: string,
  chapter = 1,
): ReaderContextualMention => ({
  id,
  chapter,
  sequence: 1,
  text,
  quote: null,
  sourceParagraph: 1,
  importance: "notable",
  status: "confirmed",
  kind: "observation",
  sourceClaimKind: "observation",
  sourceTopic: topic("northern-continent", "Upper Reach"),
});

/** A page known only through other topics' claims, as run f's deity pages are. */
function connectionOnlyPage(
  overrides: Partial<ReaderEntityPage> = {},
): ReaderEntityPage {
  return {
    ...personPage([]),
    topic: { ...topic("goddess", "Lamplight Mother"), kind: "deity" },
    overviewStatus: "evidence_fallback",
    summary: null,
    summaryChapter: null,
    ...overrides,
  };
}

describe("READER_CONNECTION_RECORD", () => {
  it("is on unless set to 0", () => {
    expect(connectionRecordEnabled({})).toBe(true);
    expect(connectionRecordEnabled({ READER_CONNECTION_RECORD: "1" })).toBe(
      true,
    );
    expect(connectionRecordEnabled({ READER_CONNECTION_RECORD: "0" })).toBe(
      false,
    );
  });

  it("records a page with no own facts through its typed connections, in their stored words", () => {
    const page = connectionOnlyPage({
      relationships: [
        relationship(
          "r1",
          "Oren Vale’s aunt keeps a shrine to the Lamplight Mother.",
          1,
        ),
        relationship("r2", "Tam Hollis is the Lamplight Mother.", 2, {
          predicate: "same_identity_as",
          relevance: 9,
        }),
      ],
      structuredConnections: [
        structuredConnection(
          "s1",
          "Bastian mentions the Lamplight Mother’s chapel.",
          6,
          { sequence: 4, relevance: 3 },
        ),
        structuredConnection(
          "s2",
          "Bastian mentions the Lamplight Mother’s chapel.",
          6,
          { sequence: 2, relevance: 3 },
        ),
      ],
      contextualMentions: [
        contextMention(
          "m1",
          "The Upper Reach honours five old powers, the Lamplight Mother among them.",
        ),
      ],
    });

    const article = buildReaderArticle(page, { connectionRecord: true });

    expect(article.lead).toBe(
      "Oren Vale’s aunt keeps a shrine to the Lamplight Mother.",
    );
    expect(
      buildReaderChapterTimeline(page, article, { connectionRecord: true }),
    ).toEqual([
      {
        chapter: 6,
        items: [
          {
            text: "Bastian mentions the Lamplight Mother’s chapel.",
            claimIds: ["s2", "s1"],
          },
        ],
      },
      {
        chapter: 1,
        items: [
          {
            text: "Oren Vale’s aunt keeps a shrine to the Lamplight Mother.",
            claimIds: ["r1"],
          },
        ],
      },
    ]);
    // The Context row keeps its own section either way.
    expect(article.sections.map((section) => section.title)).toEqual([
      "Context",
    ]);
  });

  it("restores the former fallback lead and empty record at 0", () => {
    const page = connectionOnlyPage({
      relationships: [relationship("r1", "Klein Moretti prays.", 1)],
      contextualMentions: [contextMention("m1", "A mention.")],
    });

    const article = buildReaderArticle(page, { connectionRecord: false });

    expect(article.lead).toBe(
      "This topic is known through its connection to Upper Reach.",
    );
    expect(
      buildReaderChapterTimeline(page, article, { connectionRecord: false }),
    ).toEqual([]);
  });

  it("writes no lead for a page known only through name matches", () => {
    const page = connectionOnlyPage({
      contextualMentions: [contextMention("m1", "A mention.")],
    });

    const article = buildReaderArticle(page, { connectionRecord: true });

    expect(article.lead).toBeNull();
    expect(
      buildReaderChapterTimeline(page, article, { connectionRecord: true }),
    ).toEqual([]);
    expect(article.sections.map((section) => section.title)).toEqual([
      "Context",
    ]);
  });

  it("leads with the most relevant connection, the earliest among equals", () => {
    const page = connectionOnlyPage({
      relationships: [
        relationship("r1", "Earlier context.", 1, { relevance: 2 }),
        relationship("r2", "First strongest.", 3, { relevance: 8 }),
        relationship("r3", "Later strongest.", 4, { relevance: 8 }),
      ],
    });

    expect(buildReaderArticle(page, { connectionRecord: true }).lead).toBe(
      "First strongest.",
    );
  });
});

/** Deterministic PRNG so the property is reproducible without a new dependency. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function randomPage(random: () => number): ReaderEntityPage {
  const pick = <T,>(values: readonly T[]) =>
    values[Math.floor(random() * values.length)] as T;
  const count = (max: number) => Math.floor(random() * (max + 1));
  const texts = ["A.", "B is here.", "C was there.", "D owns E."];
  const statuses = ["observed", "confirmed", "claimed"] as const;
  const importances = ["critical", "notable", "context"] as const;
  const base = () => ({
    chapter: 1 + count(4),
    sequence: count(5),
    text: pick(texts),
    quote: random() < 0.8 ? "quote" : null,
    sourceParagraph: 1,
    importance: pick(importances),
    status: pick(statuses),
  });
  let id = 0;
  const next = (prefix: string) => `${prefix}${(id += 1)}`;
  const observations = Array.from({ length: count(2) }, () => ({
    id: next("o"),
    ...base(),
  }));
  const relationships = Array.from({ length: count(4) }, () => ({
    id: next("r"),
    ...base(),
    predicate: pick(["owns", "same_identity_as", "knows_about"]),
    direction: pick(["incoming", "outgoing"] as const),
    relatedTopic: topic("other", "Other"),
    relevance: count(8),
  }));
  const structuredConnections = Array.from({ length: count(3) }, () => ({
    id: next("s"),
    ...base(),
    kind: "other",
    position: null,
    amount: null,
    unit: null,
    direction: pick(["incoming", "outgoing"] as const),
    relatedTopic: topic("other", "Other"),
    relevance: count(8),
  }));
  const summary = random() < 0.3 ? "A written overview." : null;
  return connectionOnlyPage({
    summary,
    overviewStatus: summary ? "generated" : "evidence_fallback",
    observations,
    relationships,
    structuredConnections,
    contextualMentions: Array.from({ length: count(2) }, () =>
      contextMention(next("m"), pick(texts)),
    ),
    chapterUpdates:
      random() < 0.2
        ? [{ snapshotId: "snap", chapter: 2, items: [{ text: "U.", claimIds: [] }] }]
        : [],
  });
}

describe("READER_CONNECTION_RECORD properties", () => {
  it("selects only stored text, cites every connection once, and leaves pages with own facts unchanged", () => {
    const random = seeded(20261206);
    for (let run = 0; run < 500; run += 1) {
      const page = randomPage(random);
      const on = buildReaderArticle(page, { connectionRecord: true });
      const off = buildReaderArticle(page, { connectionRecord: false });
      const onTimeline = buildReaderChapterTimeline(page, on, {
        connectionRecord: true,
      });
      const offTimeline = buildReaderChapterTimeline(page, off, {
        connectionRecord: false,
      });
      const connections = [
        ...page.relationships.filter(
          (claim) => !isIdentityPredicate(claim.predicate),
        ),
        ...page.structuredConnections,
      ];
      const byId = new Map(
        [...page.observations, ...connections].map((claim) => [claim.id, claim]),
      );

      // Off ignores typed connections entirely: the former rendering.
      const bare = { ...page, relationships: [], structuredConnections: [] };
      expect(off).toEqual(buildReaderArticle(bare, { connectionRecord: false }));
      expect(offTimeline).toEqual(
        buildReaderChapterTimeline(
          bare,
          buildReaderArticle(bare, { connectionRecord: false }),
          { connectionRecord: false },
        ),
      );

      // On, code writes no lead: it is stored text or absent.
      const storedTexts = new Set([
        ...(page.summary ? [page.summary] : []),
        ...page.observations.map((claim) => claim.text),
        ...connections.map((claim) => claim.text),
      ]);
      if (on.lead !== null) expect(storedTexts.has(on.lead)).toBe(true);
      if (connections.length > 0 || page.observations.length > 0) {
        expect(on.lead).not.toBeNull();
      }

      if (page.observations.length > 0) {
        // A page with own facts keeps its record, and a lead comes from
        // its summary or its own facts, never from a connection.
        expect(onTimeline).toEqual(offTimeline);
        const own = new Set([
          ...(page.summary ? [page.summary] : []),
          ...page.observations.map((claim) => claim.text),
        ]);
        expect(on.lead !== null && own.has(on.lead)).toBe(true);
        if (page.summary) expect(on).toEqual(off);
        continue;
      }
      if (page.chapterUpdates.length > 0) {
        expect(onTimeline).toEqual(offTimeline);
        continue;
      }
      const cited = onTimeline.flatMap((group) =>
        group.items.flatMap((item) => item.claimIds),
      );
      expect([...cited].sort()).toEqual(
        connections.map((claim) => claim.id).sort(),
      );
      const chapters = onTimeline.map((group) => group.chapter);
      expect(chapters).toEqual([...chapters].sort((a, b) => b - a));
      expect(new Set(chapters).size).toBe(chapters.length);
      for (const group of onTimeline) {
        for (const item of group.items) {
          for (const claimId of item.claimIds) {
            expect(byId.get(claimId)?.text).toBe(item.text);
            expect(byId.get(claimId)?.chapter).toBe(group.chapter);
          }
        }
        const texts = group.items.map((item) => item.text);
        expect(new Set(texts).size).toBe(texts.length);
      }
    }
  });
});
