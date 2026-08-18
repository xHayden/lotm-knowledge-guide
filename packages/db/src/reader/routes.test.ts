import { describe, expect, it } from "vitest";
import {
  legacyReaderSlugBase,
  readerEntityPath,
  reservedReaderSlugs,
  resolveReaderSlug,
  slugifyReaderName,
} from "./routes";

const free = async () => false;
const taken = (...slugs: string[]) => {
  const set = new Set(slugs);
  return async (candidate: string) => set.has(candidate);
};

describe("slugifyReaderName", () => {
  it("keeps the reader's name as the URL", () => {
    expect(slugifyReaderName("Klein Moretti")).toBe("klein-moretti");
    expect(slugifyReaderName("Zhou Mingrui")).toBe("zhou-mingrui");
  });

  it("folds diacritics rather than dropping the character", () => {
    expect(slugifyReaderName("Café Ravel")).toBe("cafe-ravel");
  });

  it("collapses punctuation without leaving edge separators", () => {
    expect(slugifyReaderName("Klein's mother")).toBe("klein-s-mother");
    expect(slugifyReaderName("  —The Fool—  ")).toBe("the-fool");
  });

  it("never returns an empty slug", () => {
    expect(slugifyReaderName("!!!")).toBe("topic");
    expect(slugifyReaderName("")).toBe("topic");
  });

  it("produces only the shape the database check constraint accepts", () => {
    const shape = /^[a-z0-9]+(-[a-z0-9]+)*$/u;
    for (const name of ["A — B", "…Ma'am!", "Über Straße", "7½ Rue"]) {
      expect(slugifyReaderName(name)).toMatch(shape);
    }
  });
});

describe("resolveReaderSlug", () => {
  it("gives a free name its bare URL", async () => {
    expect(await resolveReaderSlug("Melissa", free)).toBe("melissa");
  });

  it("climbs a numeric ladder only where a name genuinely collides", async () => {
    expect(await resolveReaderSlug("Klein", taken("klein"))).toBe("klein-2");
    expect(await resolveReaderSlug("Klein", taken("klein", "klein-2"))).toBe(
      "klein-3",
    );
  });

  /**
   * An article whose name matches a route would be served by the route instead
   * — the page would be silently unreachable rather than visibly broken, which
   * is the harder failure to notice.
   */
  it("refuses a slug that a site route already owns", async () => {
    expect(await resolveReaderSlug("Search", free)).toBe("search-2");
    expect(await resolveReaderSlug("Chat", free)).toBe("chat-2");
    expect(await resolveReaderSlug("Progress", free)).toBe("progress-2");
  });

  it("keeps climbing when the reserved name's first rung is also taken", async () => {
    expect(await resolveReaderSlug("Search", taken("search-2"))).toBe(
      "search-3",
    );
  });

  it("fails loudly instead of looping forever", async () => {
    await expect(
      resolveReaderSlug("Klein", async () => true, { maxRungs: 3 }),
    ).rejects.toThrow("READER_SLUG_LADDER_EXHAUSTED");
  });

  it("reserves every route the app actually serves", () => {
    for (const route of ["api", "search", "progress", "images", "chat", "sign-in"]) {
      expect(reservedReaderSlugs.has(route)).toBe(true);
    }
  });
});

describe("legacyReaderSlugBase", () => {
  it("recovers the name from a legacy preferred-name slug", () => {
    expect(legacyReaderSlugBase("zhou-mingrui-c03b134c")).toBe("zhou-mingrui");
  });

  it("recovers the name from a legacy alias slug's two fragments", () => {
    expect(legacyReaderSlugBase("feysac-4da27df7-46a52bda")).toBe("feysac");
  });

  it("leaves a current slug untouched", () => {
    expect(legacyReaderSlugBase("klein-moretti")).toBe("klein-moretti");
    expect(legacyReaderSlugBase("melissa-2")).toBe("melissa-2");
  });
});

describe("readerEntityPath", () => {
  it("serves articles from the /e/ namespace by name", () => {
    expect(readerEntityPath("klein-moretti")).toBe("/e/klein-moretti");
  });
});
