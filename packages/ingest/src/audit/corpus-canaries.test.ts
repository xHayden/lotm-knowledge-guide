import { describe, expect, it } from "vitest";
import { evaluateDivinationBookCanary } from "./corpus-canaries";

describe("corpus regression canaries", () => {
  it("requires artifact form, acquisition, ritual edge, and evidence", () => {
    const checks = evaluateDivinationBookCanary({
      titleEntityCount: 1,
      descriptiveClaims: [
        {
          readerText:
            "The Field Manual is thread-bound and uses vertical script.",
          evidenceText:
            "a thread-bound Field Manual. Its vertical script was difficult to read.",
        },
      ],
      acquisitionRelationships: [
        {
          readerText: "Mara bought the Field Manual.",
          evidenceText: "Mara bought the Field Manual.",
        },
      ],
      ritualRelationships: [
        {
          readerText:
            "The Orientation Ritual is described in the Field Manual.",
          evidenceText:
            "The orientation ritual was described in the Field Manual.",
        },
      ],
      exactContinuityCounts: {
        "Klein Moretti": 1,
        "Zhou Mingrui": 1,
        "Khoy University": 1,
        "Loen Kingdom": 1,
      },
      shortenedContinuity: {
        kleinReusesKleinMoretti: true,
        tingenCityReusesCityOfTingen: true,
      },
    });

    expect(checks.every((check) => check.passed)).toBe(true);
  });

  it("fails when prose mentions a ritual but no graph edge exists", () => {
    const checks = evaluateDivinationBookCanary({
      titleEntityCount: 1,
      descriptiveClaims: [
        {
          readerText:
            "The Field Manual is thread-bound, uses vertical script, and contains the Orientation Ritual.",
          evidenceText:
            "The thread-bound Field Manual used vertical script and contained the Orientation Ritual.",
        },
      ],
      acquisitionRelationships: [],
      ritualRelationships: [],
      exactContinuityCounts: {
        "Klein Moretti": 1,
        "Zhou Mingrui": 1,
        "Khoy University": 1,
        "Loen Kingdom": 1,
      },
      shortenedContinuity: {
        kleinReusesKleinMoretti: true,
        tingenCityReusesCityOfTingen: true,
      },
    });

    expect(
      checks.find(
        (check) =>
          check.id === "chapter-2-divination-book-ritual-edge",
      )?.passed,
    ).toBe(false);
  });

  it("fails when recall phases persist the same graph edge twice", () => {
    const acquisition = {
      readerText: "Mara bought the Field Manual.",
      evidenceText: "Mara bought the Field Manual.",
    };
    const checks = evaluateDivinationBookCanary({
      titleEntityCount: 1,
      descriptiveClaims: [
        {
          readerText:
            "The Field Manual is thread-bound and uses vertical script.",
          evidenceText:
            "a thread-bound Field Manual. Its vertical script was difficult to read.",
        },
      ],
      acquisitionRelationships: [acquisition, acquisition],
      ritualRelationships: [
        {
          readerText:
            "The Orientation Ritual is described in the Field Manual.",
          evidenceText:
            "The Orientation Ritual is described in the Field Manual.",
        },
      ],
      exactContinuityCounts: {
        "Klein Moretti": 1,
        "Zhou Mingrui": 1,
        "Khoy University": 1,
        "Loen Kingdom": 1,
      },
      shortenedContinuity: {
        kleinReusesKleinMoretti: true,
        tingenCityReusesCityOfTingen: true,
      },
    });

    expect(
      checks.find(
        (check) =>
          check.id ===
          "chapter-2-divination-book-acquisition-edge",
      )?.passed,
    ).toBe(false);
  });

  it("fails when a prior exact or shortened name creates a new topic", () => {
    const checks = evaluateDivinationBookCanary({
      titleEntityCount: 1,
      descriptiveClaims: [
        {
          readerText:
            "The Field Manual is thread-bound and uses vertical script.",
          evidenceText:
            "a thread-bound Field Manual. Its vertical script was difficult to read.",
        },
      ],
      acquisitionRelationships: [
        {
          readerText: "Mara bought the Field Manual.",
          evidenceText: "Mara bought the Field Manual.",
        },
      ],
      ritualRelationships: [
        {
          readerText:
            "The Orientation Ritual is described in the Field Manual.",
          evidenceText:
            "The Orientation Ritual is described in the Field Manual.",
        },
      ],
      exactContinuityCounts: {
        "Klein Moretti": 2,
        "Zhou Mingrui": 1,
        "Khoy University": 1,
        "Loen Kingdom": 1,
      },
      shortenedContinuity: {
        kleinReusesKleinMoretti: false,
        tingenCityReusesCityOfTingen: true,
      },
    });

    expect(
      checks.find(
        (check) =>
          check.id ===
          "chapter-2-exact-prior-names-single-topic",
      )?.passed,
    ).toBe(false);
    expect(
      checks.find(
        (check) =>
          check.id ===
          "chapter-2-shortened-prior-names-reused",
      )?.passed,
    ).toBe(false);
  });
});
