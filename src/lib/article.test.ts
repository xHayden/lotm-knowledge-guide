import { describe, expect, it } from "vitest";
import type { ReaderEntityPage, ReaderObservation } from "@lotm/db";
import {
  buildReaderArticle,
  buildReaderChapterTimeline,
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
      name: "Klein Moretti",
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
