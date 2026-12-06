import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  compareSurfaces,
  parseChapterList,
  parseSpoilerAuditArguments,
  runSpoilerDifferential,
  surfaceRecorder,
  type Arm,
  type RecordSurface,
  type SpoilerDifferentialPlan,
} from "./differential";

/**
 * An invented corpus with one late page join: a persona's page joins its
 * holder's page only from Chapter 4, when the join claim is published. It
 * stands in for a run database: the truncated arm drops every row above the
 * chapter, as the clone's truncation does.
 */
interface Corpus {
  designations: Array<{ id: string; entityId: string; name: string; chapter: number }>;
  joins: Array<{ id: string; holderId: string; personaId: string; chapter: number; text: string }>;
  facts: Array<{ id: string; entityId: string; chapter: number; text: string }>;
}

const corpus: Corpus = {
  designations: [
    { id: "name-1", entityId: "entity-warden", name: "Lantern Warden", chapter: 1 },
    { id: "name-2", entityId: "entity-clerk", name: "Tide Clerk", chapter: 1 },
    { id: "name-3", entityId: "entity-keeper", name: "Moss Keeper", chapter: 2 },
    { id: "name-4", entityId: "entity-ferry", name: "Glass Ferry", chapter: 5 },
  ],
  joins: [
    {
      id: "join-1",
      holderId: "entity-warden",
      personaId: "entity-keeper",
      chapter: 4,
      text: "The warden is shown to wear the keeper's mask.",
    },
  ],
  facts: [
    { id: "fact-1", entityId: "entity-keeper", chapter: 2, text: "The keeper trades pressed ferns." },
    { id: "fact-2", entityId: "entity-warden", chapter: 1, text: "The warden trims the harbor lamps." },
    { id: "fact-3", entityId: "entity-clerk", chapter: 3, text: "The clerk logs a silent tide." },
  ],
};
const corpusText = [
  ...corpus.designations.map((row) => row.name),
  ...corpus.joins.map((row) => row.text),
  ...corpus.facts.map((row) => row.text),
];

const slugOf = (name: string) => name.toLowerCase().replaceAll(" ", "-");

/** Arms over the in-memory corpus: each gets its own copy, so nothing persists between arms. */
function inMemoryArms(source: Corpus) {
  return async <T>(chapter: number, arm: Arm, body: (tx: Corpus) => Promise<T>): Promise<T> => {
    const copy = structuredClone(source);
    if (arm === "truncated") {
      copy.designations = copy.designations.filter((row) => row.chapter <= chapter);
      copy.joins = copy.joins.filter((row) => row.chapter <= chapter);
      copy.facts = copy.facts.filter((row) => row.chapter <= chapter);
    }
    return body(copy);
  };
}

interface Probes {
  slugs: string[];
  names: Array<{ id: string; name: string }>;
}

/**
 * A miniature reader. `gatePageJoins: false` is the planted bug, modelled on
 * mutant M1 of the December 6 differential: the page-join claim is applied
 * without its chapter gate, so a reader before Chapter 4 already sees the two
 * pages joined. Every other read is chapter-gated.
 */
function miniatureReader(gatePageJoins: boolean) {
  return async (tx: Corpus, chapter: number, probes: Probes, record: RecordSurface) => {
    const names = tx.designations.filter((row) => row.chapter <= chapter);
    const joins = tx.joins.filter((row) => !gatePageJoins || row.chapter <= chapter);
    const pageOf = (entityId: string) =>
      joins.find((join) => join.personaId === entityId)?.holderId ?? entityId;
    const page = (entityId: string) => {
      const members = [entityId, ...joins.filter((join) => join.holderId === entityId).map((join) => join.personaId)];
      const heading = names.find((row) => row.entityId === entityId);
      return heading
        ? {
            heading: heading.name,
            members,
            facts: tx.facts
              .filter((fact) => members.includes(fact.entityId) && fact.chapter <= chapter)
              .map((fact) => fact.text),
          }
        : null;
    };
    for (const row of names) {
      if (pageOf(row.entityId) === row.entityId) record("index", row.entityId, { heading: row.name, slug: slugOf(row.name) });
    }
    for (const slug of probes.slugs) {
      const row = names.find((name) => slugOf(name.name) === slug);
      record("pages", slug, row ? page(pageOf(row.entityId)) : null);
    }
    for (const probe of probes.names) {
      const hits = names.filter((row) => row.name.toLowerCase().includes(probe.name.slice(0, 4).toLowerCase()));
      record("search", `name:${probe.id}`, hits.map((row) => slugOf(row.name)));
    }
  };
}

function plan(gatePageJoins: boolean): SpoilerDifferentialPlan<Corpus, Probes> {
  return {
    chapters: [1, 2, 3, 4, 5],
    withArm: inMemoryArms(corpus),
    // Probes come from the full corpus, including names a reader meets later.
    probes: async (tx) => ({
      slugs: tx.designations.map((row) => slugOf(row.name)),
      names: tx.designations.map((row) => ({ id: row.id, name: row.name })),
    }),
    project: miniatureReader(gatePageJoins),
  };
}

describe("spoiler differential over an invented corpus", () => {
  it("finds no difference when every read is chapter-gated, and compares real values", async () => {
    const results = await runSpoilerDifferential(plan(true));
    expect(results.map((result) => result.differences)).toEqual([[], [], [], [], []]);
    // Non-vacuous: each chapter recorded index, page and search values.
    for (const result of results) {
      expect(result.sizes.index).toBeGreaterThan(0);
      expect(result.sizes.pages).toBe(4);
      expect(result.sizes.search).toBe(4);
    }
  });

  it("detects the planted page-join gate bug before the join's chapter, and only there", async () => {
    const before = structuredClone(corpus);
    const results = await runSpoilerDifferential(plan(false));
    const byChapter = Object.fromEntries(results.map((result) => [result.chapter, result.differences]));

    for (const chapter of [1, 2, 3]) expect(byChapter[chapter]?.length).toBeGreaterThan(0);
    for (const chapter of [4, 5]) expect(byChapter[chapter]).toEqual([]);

    // Chapter 2: the keeper is visible, yet its page and index entry already
    // belong to the warden on the full corpus.
    expect(byChapter[2]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ surface: "pages", key: "lantern-warden" }),
        expect.objectContaining({ surface: "pages", key: "moss-keeper" }),
        expect.objectContaining({ surface: "index", key: "entity-keeper", full: null }),
      ]),
    );
    // Chapter 1: the keeper is not even named yet; its later page still leaks
    // into the warden's members.
    expect(byChapter[1]).toEqual([
      expect.objectContaining({ surface: "pages", key: "lantern-warden" }),
    ]);
    // The arms never write back to the source corpus.
    expect(corpus).toEqual(before);
  });

  it("reports only surfaces, chapters, probe keys and hashes, never corpus text", async () => {
    const results = await runSpoilerDifferential(plan(false));
    const serialized = JSON.stringify(results);
    for (const text of corpusText) expect(serialized).not.toContain(text);
    for (const result of results) {
      for (const difference of result.differences) {
        expect(Object.keys(difference).sort()).toEqual(["chapter", "full", "key", "surface", "truncated"]);
        for (const hash of [difference.full, difference.truncated]) {
          if (hash !== null) expect(hash).toMatch(/^[0-9a-f]{16}$/u);
        }
      }
    }
  });
});

describe("surface comparison", () => {
  it("hashes canonically: key order is ignored, array order and dates are kept", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
    expect(canonicalJson({ at: new Date("2026-12-06T00:00:00.000Z") })).toBe('{"at":"2026-12-06T00:00:00.000Z"}');
    expect(canonicalJson({ gone: undefined, kept: null })).toBe('{"kept":null}');
  });

  it("reports a key present in one arm only, with a null hash on the other side", () => {
    const full = surfaceRecorder();
    const truncated = surfaceRecorder();
    full.record("pages", "alpha", { heading: "A" });
    truncated.record("pages", "alpha", { heading: "A" });
    full.record("pages", "beta", null);
    truncated.record("graph", "all", []);
    const differences = compareSurfaces(3, full.digests, truncated.digests);
    expect(differences).toEqual([
      { chapter: 3, surface: "graph", key: "all", full: null, truncated: expect.stringMatching(/^[0-9a-f]{16}$/u) },
      { chapter: 3, surface: "pages", key: "beta", full: expect.stringMatching(/^[0-9a-f]{16}$/u), truncated: null },
    ]);
  });

  it("refuses a key recorded twice on one surface instead of overwriting it", () => {
    const { record } = surfaceRecorder();
    record("pages", "alpha", 1);
    expect(() => record("pages", "alpha", 2)).toThrow("SPOILER_DIFFERENTIAL_DUPLICATE_KEY: pages");
  });
});

describe("command arguments", () => {
  it("parses chapter ranges and lists", () => {
    expect(parseChapterList("1:8")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(parseChapterList("5,3,5,1")).toEqual([1, 3, 5]);
    expect(parseChapterList("6")).toEqual([6]);
    for (const bad of ["0:2", "8:1", "a", "", "1,,2", "-1", "2.5"]) {
      expect(() => parseChapterList(bad)).toThrow(/^SPOILER_AUDIT_USAGE/u);
    }
  });

  it("accepts both argument forms and never echoes a rejected value", () => {
    expect(parseSpoilerAuditArguments(["--", "--template", "lotm_run_x", "--chapters=1:3"])).toEqual({
      template: "lotm_run_x",
      chapters: [1, 2, 3],
      out: null,
    });
    expect(parseSpoilerAuditArguments(["--template=a", "--chapters", "2", "--out", "dir"]).out).toBe("dir");
    const secret = "postgresql://invented:invented-secret@127.0.0.1:9/postgres";
    for (const argv of [[secret], ["--database", secret], ["--template", "a"], ["--template", "a", "--template", "b", "--chapters", "1"]]) {
      let message = "";
      try {
        parseSpoilerAuditArguments(argv);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/^SPOILER_AUDIT_USAGE/u);
      expect(message).not.toContain("invented-secret");
    }
  });
});
