import { describe, expect, it } from "vitest";
import { createReaderScope } from "./scope";

describe("createReaderScope", () => {
  it("starts a new reader at Chapter 1", () => {
    const scope = createReaderScope({
      bookId: "book-id",
      bookSlug: "book",
      requestedChapter: 1,
      publishedThroughChapter: 1430,
    });

    expect(scope.chapter).toBe(1);
  });

  it("never permits a chapter beyond the published boundary", () => {
    const scope = createReaderScope({
      bookId: "book-id",
      bookSlug: "book",
      requestedChapter: 900,
      publishedThroughChapter: 27,
    });

    expect(scope.chapter).toBe(27);
  });

  it("fails closed to Chapter 1 before any chapter is published", () => {
    const scope = createReaderScope({
      bookId: "book-id",
      bookSlug: "book",
      requestedChapter: 300,
      publishedThroughChapter: 0,
    });

    expect(scope.chapter).toBe(1);
    expect(scope.publishedThroughChapter).toBe(0);
  });
});
