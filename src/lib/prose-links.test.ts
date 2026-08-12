import { describe, expect, it } from "vitest";
import type { ReaderTopic } from "@lotm/db";
import { buildProseSegments } from "./prose-links";

const topic = (name: string, entityId: string): ReaderTopic => ({
  entityId,
  slug: entityId,
  name,
  firstKnownChapter: 1,
});

const linkedNames = (segments: ReturnType<typeof buildProseSegments>) =>
  segments.filter((segment) => segment.topic !== null).map((s) => s.text);

describe("buildProseSegments", () => {
  // The lord-of-storms case from the ch1-10 triage: Aguesid's published
  // designation "Lord" (a real title row) entered the alternation via linked
  // designation expansion, while the page's own name "Lord of Storms" was
  // excluded as a self topic — so the longest-match protection vanished and
  // "Lord" hyperlinked part of the god's own name to the Prime Minister's page.
  it("shields a bare designation inside the page's own longer name", () => {
    const aguesid = topic("Lord", "lord-aguesid-negan");
    const segments = buildProseSegments(
      "The Lord of Storms is one of the orthodox gods.",
      [aguesid],
      ["Lord of Storms"],
    );
    expect(linkedNames(segments)).toEqual([]);
    expect(
      segments.find((segment) => segment.text === "Lord of Storms"),
    ).toEqual({ text: "Lord of Storms", topic: null });
    expect(segments.map((segment) => segment.text).join("")).toBe(
      "The Lord of Storms is one of the orthodox gods.",
    );
  });

  it("still links the same bare designation when it stands alone", () => {
    const aguesid = topic("Lord", "lord-aguesid-negan");
    const segments = buildProseSegments(
      "The Lord of Storms granted him the title of a Lord.",
      [aguesid],
      ["Lord of Storms"],
    );
    expect(linkedNames(segments)).toEqual(["Lord"]);
    const linked = segments.filter((segment) => segment.topic !== null);
    expect(linked[0].topic?.entityId).toBe("lord-aguesid-negan");
  });

  it("shield matching is case-insensitive like linking", () => {
    const aguesid = topic("Lord", "lord-aguesid-negan");
    const segments = buildProseSegments(
      "the lord of storms was worshipped",
      [aguesid],
      ["Lord of Storms"],
    );
    expect(linkedNames(segments)).toEqual([]);
  });

  it("the shield wins an exact-name collision with a topic", () => {
    // A page whose own designation string equals another entity's linkable
    // name must render it as plain text — never link its own name away.
    const other = topic("Father", "someone-else");
    const segments = buildProseSegments("Father was lying to me.", [other], [
      "Father",
    ]);
    expect(linkedNames(segments)).toEqual([]);
  });

  // Existing-behavior controls: without selfNames the segmentation behaves as
  // the component always did.
  it("links the longest topic name at a position (no selfNames)", () => {
    const klein = topic("Klein Moretti", "klein");
    const bare = topic("Klein", "klein");
    const segments = buildProseSegments(
      "Klein Moretti woke up.",
      [bare, klein],
      [],
    );
    expect(linkedNames(segments)).toEqual(["Klein Moretti"]);
  });

  it("respects word boundaries", () => {
    const aguesid = topic("Lord", "lord-aguesid-negan");
    const segments = buildProseSegments("His Lordship arrived.", [aguesid], []);
    expect(linkedNames(segments)).toEqual([]);
  });

  it("returns the whole text as one plain segment with no names", () => {
    expect(buildProseSegments("Nothing to link.", [], [])).toEqual([
      { text: "Nothing to link.", topic: null },
    ]);
  });

  it("ignores single-character names", () => {
    const stub = topic("A", "stub");
    const segments = buildProseSegments("A quiet evening.", [stub], ["B"]);
    expect(segments).toEqual([{ text: "A quiet evening.", topic: null }]);
  });

  it("escapes regex metacharacters in names", () => {
    const org = topic("Blackthorn (Security) Company", "blackthorn");
    const segments = buildProseSegments(
      "He joined the Blackthorn (Security) Company yesterday.",
      [org],
      [],
    );
    expect(linkedNames(segments)).toEqual(["Blackthorn (Security) Company"]);
  });
});
