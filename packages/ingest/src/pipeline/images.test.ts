import { describe, expect, it } from "vitest";
import {
  chapterImageInputHash,
  chapterImageProjection,
} from "./images";

describe("chapter-positioned images", () => {
  it("uses only stable source placement data", () => {
    expect(chapterImageProjection).toBe("chapter-placement-v1");
    const placement = {
      assetHash: "asset-hash",
      placementId: "placement-id",
      domOrder: 4,
      sourceLocator: { href: "chapter-12.xhtml", index: 4 },
      chapter: 12,
    };
    expect(chapterImageInputHash(placement)).toBe(
      chapterImageInputHash(placement),
    );
    expect(
      chapterImageInputHash({ ...placement, chapter: 13 }),
    ).not.toBe(chapterImageInputHash(placement));
  });
});
