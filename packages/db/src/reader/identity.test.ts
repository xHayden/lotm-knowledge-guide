import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { isIdentityPredicate } from "../domain";
import {
  computeNameUnionGroups,
  readerIdentityComponentStatusValues,
  resolveReaderIdentityIndex,
  selectReaderIdentityPolicyWithinComponent,
  type NameUnionRow,
} from "./identity";
import type { EligibleReaderDesignation } from "./policies";
import { createReaderScope } from "./scope";

function designation(
  id: string,
  entityId: string,
  displayName: string,
  firstKnownChapter: number,
  nameKind: NonNullable<
    EligibleReaderDesignation["nameKind"]
  >,
  sourceOrder: number,
): EligibleReaderDesignation {
  return {
    id,
    entityId,
    normalizedName: displayName.toLocaleLowerCase(),
    displayName,
    slug: `${displayName.toLocaleLowerCase().replaceAll(" ", "-")}-${id}`,
    firstKnownChapter,
    nameKind,
    sourceOrder,
  };
}

describe("evidence-bounded identity designation hierarchy", () => {
  it("recognizes the canonical and historical identity-edge spellings", () => {
    expect(isIdentityPredicate("same_identity_as")).toBe(true);
    expect(isIdentityPredicate("is_identity_of")).toBe(true);
    expect(isIdentityPredicate("is_same_as")).toBe(true);
    expect(isIdentityPredicate("related_to")).toBe(false);
  });

  const zhou = designation(
    "zhou-name",
    "zhou-entity",
    "Zhou Mingrui",
    1,
    "name",
    2,
  );
  const klein = designation(
    "klein-name",
    "klein-entity",
    "Klein Moretti",
    1,
    "name",
    12,
  );
  const sherlock = designation(
    "sherlock-title",
    "klein-entity",
    "Sherlock Moriarty",
    50,
    "title",
    3,
  );

  it("does not use a disconnected component member", () => {
    const resolution = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      50,
      [zhou.entityId],
      [zhou, klein, sherlock],
    );

    expect(resolution?.canonicalName).toEqual(zhou);
    expect(resolution?.memberEntityIds).toEqual([zhou.entityId]);
  });

  it("uses the latest primary name across a confirmed component", () => {
    const resolution = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      50,
      [zhou.entityId, klein.entityId],
      [zhou, klein, sherlock],
    );

    expect(resolution?.canonicalName).toEqual(klein);
    expect(resolution?.memberEntityIds).toEqual([
      zhou.entityId,
      klein.entityId,
    ]);
    expect(resolution?.canonicalizeReaderReferences).toBe(true);
  });

  it("restricts a name-union component's heading to the shared key designation", () => {
    // The Unit Five blocker: a chimera member's late foreign designation must
    // not win the merged heading by recency. The name that PROVED the union is
    // the honest heading.
    const kleinMain = designation(
      "main-km",
      "klein-main",
      "Klein Moretti",
      1,
      "name",
      1,
    );
    const dupKm = designation(
      "dup-km",
      "klein-dup",
      "Klein Moretti",
      14,
      "name",
      5,
    );
    const unitFive = designation(
      "dup-unit",
      "klein-dup",
      "Unit Five",
      17,
      "name",
      99,
    );
    const unguarded = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      35,
      ["klein-main", "klein-dup"],
      [kleinMain, dupKm, unitFive],
    );
    // Without the guard, recency picks the foreign designation.
    expect(unguarded?.canonicalName.displayName).toBe("Unit Five");
    const guarded = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      35,
      ["klein-main", "klein-dup"],
      [kleinMain, dupKm, unitFive],
      new Set(["klein moretti"]),
    );
    expect(guarded?.canonicalName.displayName).toBe("Klein Moretti");
  });
});

describe("reader identity component eligibility", () => {
  it("collapses only confirmed identities", () => {
    expect(readerIdentityComponentStatusValues).toEqual(["confirmed"]);
  });
});

describe("ledger-only reader identity authority", () => {
  afterEach(() => vi.unstubAllEnvs());

  const scope = createReaderScope({
    bookId: "book-id",
    bookSlug: "test-book",
    requestedChapter: 4,
    publishedThroughChapter: 20,
  });
  const names = [
    designation("first-name", "first", "Shared Name", 1, "name", 1),
    designation("second-name", "second", "Shared Name", 2, "name", 1),
  ];
  const seeds = names.map((name) => ({
    entityId: name.entityId,
    name: name.displayName,
  }));

  // Real Drizzle SQL generation and row decoding; no live database or writes.
  // The supplied edge rows represent the result of the eligibility query,
  // whose book/chapter/status/adjudication predicates are asserted below.
  function fixture(
    options: { confirmedEdge?: boolean; futureName?: boolean; duplicate?: boolean } = {},
  ) {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const db = drizzle(async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes('from "knowledge"."reviewed_identity_duplicates"')) {
        return { rows: options.duplicate ? [["first", "second"]] : [] };
      }
      if (sql.includes('from "knowledge"."relationship_observations"')) {
        return {
          rows: options.confirmedEdge
            ? [["first", "second", 3, "2026-01-01T00:00:00.000Z"]]
            : [],
        };
      }
      if (sql.includes('"evidence_spans"')) {
        return {
          rows: names.map((name) => [
            name.id, name.entityId, name.normalizedName, name.displayName,
            name.slug, name.firstKnownChapter, name.nameKind, name.sourceOrder, 0,
          ]),
        };
      }
      if (sql.includes('from "knowledge"."entity_names"')) {
        return {
          rows: [
            ...names.map((name) => [
              name.entityId, name.normalizedName, name.displayName,
              name.firstKnownChapter, "person",
            ]),
            ...(options.futureName
              ? [["first", "shared name junior", "Shared Name Junior", 20, "person"]]
              : []),
          ],
        };
      }
      throw new Error(`Unexpected identity query: ${sql}`);
    }) as unknown as Database;
    return { db, queries };
  }

  it.each([undefined, "1"])("keeps equal-name entities separate with gate=%s", async (gate) => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", gate);
    vi.stubEnv("READER_NAME_UNION", "1");
    const { db, queries } = fixture();
    const index = await resolveReaderIdentityIndex(db, scope, seeds, { nameUnion: true });

    expect(index.resolve("first").memberEntityIds).toEqual(["first"]);
    expect(index.resolve("second").memberEntityIds).toEqual(["second"]);
    expect(index.resolve("first").canonicalName?.id).toBe("first-name");
    expect(index.resolve("second").canonicalName?.id).toBe("second-name");
    // No unbounded name-union query, even with an explicit legacy opt-in.
    // (edges, reviewed duplicates, designations)
    expect(queries).toHaveLength(3);
  });

  it("still collapses a confirmed ledger identity with scoped active evidence", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1");
    const { db, queries } = fixture({ confirmedEdge: true });
    const index = await resolveReaderIdentityIndex(db, scope, seeds);

    expect(index.resolve("first").memberEntityIds).toEqual(["first", "second"]);
    expect(index.resolve("first")).toEqual(index.resolve("second"));
    const edgeQuery = queries[0]!;
    expect(edgeQuery.sql).toContain('"book_id" = $');
    expect(edgeQuery.sql).toContain('"publication_state" = $');
    expect(edgeQuery.sql).toContain('"visible_from_chapter" <= $');
    expect(edgeQuery.sql).toContain('"epistemic_status" in (');
    expect(edgeQuery.sql).toContain('"claim_adjudications" adjudication');
    expect(edgeQuery.params).toEqual([
      "book-id", "published", 4, "is_identity_of", "same_identity_as",
      "is_same_as", "confirmed", "relationship",
    ]);
    expect(queries[2]!.sql).toContain('"visible_from_chapter" <= $');
    expect(queries[2]!.params).toContain(4);
  });

  it("collapses a reviewed duplicate pair from a succeeded run at its chapter", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1");
    const { db, queries } = fixture({ duplicate: true });
    const index = await resolveReaderIdentityIndex(db, scope, seeds);

    expect(index.resolve("first").memberEntityIds).toEqual(["first", "second"]);
    expect(index.resolve("first")).toEqual(index.resolve("second"));
    const duplicateQuery = queries.find((query) =>
      query.sql.includes('from "knowledge"."reviewed_identity_duplicates"'))!;
    expect(duplicateQuery.sql).toContain('inner join "knowledge"."ingestion_runs"');
    expect(duplicateQuery.sql).toContain('"visible_from_chapter" <= $');
    expect(duplicateQuery.sql).toContain('"state" = $');
    expect(duplicateQuery.params).toEqual(["book-id", 4, "book-id", "succeeded"]);
  });

  it("ignores reviewed duplicates when READER_IDENTITY_DUPLICATES=0", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1");
    vi.stubEnv("READER_IDENTITY_DUPLICATES", "0");
    const { db, queries } = fixture({ duplicate: true });
    const index = await resolveReaderIdentityIndex(db, scope, seeds);

    expect(index.resolve("first").memberEntityIds).toEqual(["first"]);
    expect(index.resolve("second").memberEntityIds).toEqual(["second"]);
    expect(queries.some((query) =>
      query.sql.includes('"reviewed_identity_duplicates"'))).toBe(false);
  });

  it("does not let future name rows change earlier component membership", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "1");
    const before = fixture();
    const after = fixture({ futureName: true });
    const left = await resolveReaderIdentityIndex(before.db, scope, seeds);
    const right = await resolveReaderIdentityIndex(after.db, scope, seeds);
    for (const seed of seeds) {
      expect(right.resolve(seed.entityId)).toEqual(left.resolve(seed.entityId));
    }
    expect(after.queries).toEqual(before.queries);
    expect(after.queries).toHaveLength(3);
  });

  it("restores the old name-union behavior only through explicit rollback", async () => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "0");
    vi.stubEnv("READER_NAME_UNION", undefined);
    const { db, queries } = fixture();
    const index = await resolveReaderIdentityIndex(db, scope, seeds);
    expect(index.resolve("first").memberEntityIds).toEqual(["first", "second"]);
    expect(queries).toHaveLength(4);
    // Reproduce the old future-row suppression at the same Chapter 4 boundary.
    // This behavior is retained for rollback, not endorsed as spoiler-safe.
    const future = fixture({ futureName: true });
    const changed = await resolveReaderIdentityIndex(future.db, scope, seeds);
    expect(changed.resolve("first").memberEntityIds).toEqual(["first"]);
  });

  it.each(["environment", "caller"])("respects the old %s opt-out during rollback", async (optOut) => {
    vi.stubEnv("READER_LEDGER_IDENTITY_ONLY", "0");
    vi.stubEnv("READER_NAME_UNION", optOut === "environment" ? "0" : "1");
    const { db, queries } = fixture();
    const index = await resolveReaderIdentityIndex(
      db, scope, seeds, optOut === "caller" ? { nameUnion: false } : undefined,
    );
    expect(index.resolve("first").memberEntityIds).toEqual(["first"]);
    expect(queries).toHaveLength(3);
  });
});

describe("legacy rollback computeNameUnionGroups", () => {
  // Fixtures mirror the real corpus poison cases the guards were validated on.
  const row = (
    entityId: string,
    normalizedName: string,
    visibleFromChapter: number,
    kind = "person",
    displayName?: string,
  ): NameUnionRow => ({
    entityId,
    normalizedName,
    displayName: displayName ?? normalizedName,
    visibleFromChapter,
    kind,
  });

  it("unions a genuine duplicate pair and strips a chimera's late poison row (G3)", () => {
    const groups = computeNameUnionGroups([
      // Klein main: born ch1 as "klein" + "klein moretti".
      row("klein-main", "klein", 1),
      row("klein-main", "klein moretti", 1),
      // Duplicate Klein: born ch13, "klein moretti" at ch14.
      row("klein-dup", "klein", 13),
      row("klein-dup", "klein moretti", 14),
      // Chimera: born ch19 as "ince zangwill"; "klein moretti" arrived ch20.
      row("chimera", "ince zangwill", 19),
      row("chimera", "klein moretti", 20),
      // Real Ince stub.
      row("ince-real", "ince zangwill", 19),
    ]);
    // "klein moretti": chimera's row shares no token with its ch19 anchor
    // ("ince zangwill"), so only the genuine pair unions. "ince zangwill":
    // both entities anchor on it. NO transitive Klein⊕Ince chain.
    expect(groups).toHaveLength(2);
    const memberSets = groups.map((group) =>
      group.members.map((member) => member.entityId).sort(),
    );
    expect(memberSets).toContainEqual(["klein-dup", "klein-main"]);
    expect(memberSets).toContainEqual(["chimera", "ince-real"]);
    // The shared key that proved each union is carried for the heading guard.
    expect(groups.map((group) => group.normalizedName).sort()).toEqual([
      "ince zangwill",
      "klein moretti",
    ]);
  });

  it("reports per-member chapters so the caller can gate pair visibility", () => {
    const [group] = computeNameUnionGroups([
      row("klein-main", "klein moretti", 1),
      row("klein-dup", "klein moretti", 14),
    ]);
    const byEntity = new Map(
      group!.members.map((member) => [member.entityId, member.chapter]),
    );
    // Union becomes visible at max(1, 14) = ch14; a ch13 reader keeps 2 pages.
    expect(byEntity.get("klein-main")).toBe(1);
    expect(byEntity.get("klein-dup")).toBe(14);
  });

  it("never unions on a possessive (G1) or article-led (G2) shared name", () => {
    expect(
      computeNameUnionGroups([
        // "klein's sister" on both the Klein absorber and the real Melissa —
        // the #1 false-merge hazard in the corpus.
        row("klein-absorber", "klein's sister", 12, "person", "Klein's sister"),
        row("melissa-real", "klein's sister", 16, "person", "Klein's sister"),
        // Title-shaped article-led name on two Hanged Man fragments — title
        // identity stays model territory.
        row("hanged-a", "the hanged man", 9),
        row("hanged-b", "the hanged man", 18),
      ]),
    ).toEqual([]);
  });

  it("blocks a granularity merge when a sibling row strictly contains the name (G4)", () => {
    expect(
      computeNameUnionGroups([
        // The house carries both "2 daffodil street" and "daffodil street".
        row("house", "2 daffodil street", 3, "place"),
        row("house", "daffodil street", 3, "place"),
        row("street", "daffodil street", 3, "place"),
      ]),
    ).toEqual([]);
  });

  it("requires matching kinds and multi-token names", () => {
    expect(
      computeNameUnionGroups([
        row("a", "spirit vision", 32, "ability"),
        row("b", "spirit vision", 32, "unknown"),
        row("c", "klein", 1),
        row("d", "klein", 13),
      ]),
    ).toEqual([]);
  });
});
