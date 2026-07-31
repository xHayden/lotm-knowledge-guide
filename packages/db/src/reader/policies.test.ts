import { describe, expect, it } from "vitest";
import {
  getReaderIdentityPolicies,
  selectReaderDesignation,
  selectReaderIdentityPolicy,
  selectReaderPresentationDirective,
} from "./policies";

describe("reader designation hierarchy", () => {
  it("selects the latest eligible primary name by source position", () => {
    const selected = selectReaderDesignation("any-book", 3, [
      {
        id: "zhou",
        text: "Zhou Mingrui",
        chapter: 1,
        nameKind: "name",
        sourceOrder: 2,
      },
      {
        id: "klein",
        text: "Klein Moretti",
        chapter: 1,
        nameKind: "name",
        sourceOrder: 12,
      },
      {
        id: "future",
        text: "A Future Name",
        chapter: 4,
        nameKind: "name",
        sourceOrder: 1,
      },
    ]);

    expect(selected).toEqual({
      policyId: null,
      sourceName: expect.objectContaining({
        id: "klein",
        text: "Klein Moretti",
      }),
    });
  });

  it("never lets a later alias or title replace a primary name", () => {
    const selected = selectReaderDesignation("any-book", 8, [
      {
        id: "roselle",
        text: "Roselle Gustav",
        chapter: 4,
        nameKind: "name",
        sourceOrder: 3,
      },
      {
        id: "roselle-short",
        text: "Roselle",
        chapter: 6,
        nameKind: "alias",
        sourceOrder: 2,
      },
      {
        id: "emperor",
        text: "Emperor Caesar",
        chapter: 8,
        nameKind: "title",
        sourceOrder: 9,
      },
    ]);

    expect(selected?.sourceName.id).toBe("roselle");
  });

  it("uses the latest fallback only until a primary name exists", () => {
    const provisional = {
      id: "relative",
      text: "Mara's elder brother",
      chapter: 1,
      nameKind: "provisional",
      sourceOrder: 1,
    };
    const title = {
      id: "captain",
      text: "the Captain",
      chapter: 2,
      nameKind: "title",
      sourceOrder: 1,
    };
    const name = {
      id: "oren",
      text: "Oren Vale",
      chapter: 3,
      nameKind: "name",
      sourceOrder: 1,
    };

    expect(
      selectReaderDesignation("any-book", 2, [
        provisional,
        title,
        name,
      ])?.sourceName.id,
    ).toBe("captain");
    expect(
      selectReaderDesignation("any-book", 3, [
        provisional,
        title,
        name,
      ])?.sourceName.id,
    ).toBe("oren");
  });

  it("uses the same source selector for presentation compatibility", () => {
    const selected = selectReaderPresentationDirective(
      "any-book",
      4,
      [
        {
          id: "name",
          text: "Roselle Gustav",
          chapter: 4,
          kind: "name",
          sourceOrder: 1,
        },
        {
          id: "title",
          text: "Emperor Caesar",
          chapter: 4,
          kind: "title",
          sourceOrder: 5,
        },
      ],
    );

    expect(selected?.sourceName.id).toBe("name");
  });

  it("has no book-specific identity or heading policies", () => {
    expect(getReaderIdentityPolicies("lord-of-the-mysteries")).toEqual([]);
    expect(
      selectReaderIdentityPolicy(
        "lord-of-the-mysteries",
        "entity",
        10,
        [],
      ),
    ).toBeNull();
  });
});
