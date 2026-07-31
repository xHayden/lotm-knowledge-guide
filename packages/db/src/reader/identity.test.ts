import { describe, expect, it } from "vitest";
import { isIdentityPredicate } from "../domain";
import {
  readerIdentityComponentStatusValues,
  selectReaderIdentityPolicyWithinComponent,
} from "./identity";
import type { EligibleReaderDesignation } from "./policies";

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

describe("reader identity component eligibility", () => {
  it("collapses only confirmed identities", () => {
    expect(readerIdentityComponentStatusValues).toEqual(["confirmed"]);
  });
});
