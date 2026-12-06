import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../client";
import { isIdentityPredicate } from "../domain";
import {
  readerIdentityComponentStatusValues,
  resolveReaderIdentityIndex,
  selectReaderIdentityPolicyWithinComponent,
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
});

describe("persona names under a joined bearer (READER_PERSONA_HEADING)", () => {
  const withKind = (
    d: EligibleReaderDesignation,
    entityKind: string,
  ): EligibleReaderDesignation => ({ ...d, entityKind });
  const zhouPerson = withKind(
    designation("zhou-name", "zhou-entity", "Zhou Mingrui", 1, "name", 2),
    "person",
  );
  const fool = withKind(
    designation("fool-name", "fool-entity", "The Fool", 6, "name", 72),
    "identity",
  );
  const mrFool = withKind(
    designation("mr-fool", "fool-entity", "Mr. Fool", 7, "title", 5),
    "identity",
  );
  const members = [zhouPerson.entityId, fool.entityId];
  afterEach(() => vi.unstubAllEnvs());

  it("keeps the bearer's primary name as the heading when a later persona joins", () => {
    const resolution = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      8,
      members,
      [zhouPerson, fool, mrFool],
    );
    expect(resolution?.canonicalName).toEqual(zhouPerson);
    expect(resolution?.memberDesignations.map((d) => d.displayName)).toEqual([
      "Zhou Mingrui",
      "The Fool",
      "Mr. Fool",
    ]);
  });

  it("lets the persona head when the bearer has no primary name yet", () => {
    const unnamedBearer = withKind(
      designation("man-desc", "zhou-entity", "the man in black", 3, "provisional", 4),
      "person",
    );
    const resolution = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      8,
      members,
      [unnamedBearer, fool],
    );
    expect(resolution?.canonicalName).toEqual(fool);
  });

  it("restores the latest-name hierarchy when the flag is 0", () => {
    vi.stubEnv("READER_PERSONA_HEADING", "0");
    const resolution = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      8,
      members,
      [zhouPerson, fool, mrFool],
    );
    expect(resolution?.canonicalName).toEqual(fool);
  });

  it("does not treat a legacy descriptor 'name' as a bearer's primary name", () => {
    const mysterious = withKind(
      designation("myst", "zhou-entity", "the mysterious man", 3, "name", 4),
      "person",
    );
    const resolution = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      8,
      members,
      [mysterious, fool],
    );
    expect(resolution?.canonicalName).toEqual(fool);
  });

  it("only a person-kind member counts as the bearer", () => {
    for (const kind of ["unknown", "organization"]) {
      const other = withKind(
        designation("other", "zhou-entity", "Tarot Club", 5, "name", 4),
        kind,
      );
      const resolution = selectReaderIdentityPolicyWithinComponent(
        "lord-of-the-mysteries",
        8,
        members,
        [other, fool],
      );
      expect(resolution?.canonicalName).toEqual(fool);
    }
  });

  it("ignores a bearer name the reader cannot see yet", () => {
    const resolution = selectReaderIdentityPolicyWithinComponent(
      "lord-of-the-mysteries",
      8,
      members,
      [withKind({ ...zhouPerson, firstKnownChapter: 9 }, "person"), fool],
    );
    expect(resolution?.canonicalName).toEqual(fool);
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

  it("keeps equal-name entities separate", async () => {
    const { db, queries } = fixture();
    const index = await resolveReaderIdentityIndex(db, scope, seeds);

    expect(index.resolve("first").memberEntityIds).toEqual(["first"]);
    expect(index.resolve("second").memberEntityIds).toEqual(["second"]);
    expect(index.resolve("first").canonicalName?.id).toBe("first-name");
    expect(index.resolve("second").canonicalName?.id).toBe("second-name");
    // No name-based union query: edges, reviewed duplicates, designations.
    expect(queries).toHaveLength(3);
  });

  it("still collapses a confirmed ledger identity with scoped active evidence", async () => {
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
    vi.stubEnv("READER_IDENTITY_DUPLICATES", "0");
    const { db, queries } = fixture({ duplicate: true });
    const index = await resolveReaderIdentityIndex(db, scope, seeds);

    expect(index.resolve("first").memberEntityIds).toEqual(["first"]);
    expect(index.resolve("second").memberEntityIds).toEqual(["second"]);
    expect(queries.some((query) =>
      query.sql.includes('"reviewed_identity_duplicates"'))).toBe(false);
  });

  it("does not let future name rows change earlier component membership", async () => {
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
});
