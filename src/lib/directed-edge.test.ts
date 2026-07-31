import { describe, expect, it } from "vitest";
import { directedEdgeGeometry } from "./directed-edge";

describe("directed edge geometry", () => {
  it("clips a horizontal edge and points the arrow at the target", () => {
    const edge = directedEdgeGeometry(
      { x: 0, y: 0, width: 20, height: 20 },
      { x: 100, y: 0, width: 20, height: 20 },
      1,
    );

    expect(edge).toMatchObject({
      startX: 10,
      startY: 0,
      tipX: 87.5,
      tipY: 0,
      baseX: 78.5,
      baseY: 0,
    });
    expect(edge?.leftY).toBeGreaterThan(0);
    expect(edge?.rightY).toBeLessThan(0);
  });

  it("keeps the arrowhead at a stable screen size while zooming", () => {
    const source = { x: 0, y: 0, width: 20, height: 20 };
    const target = { x: 200, y: 0, width: 20, height: 20 };
    const normal = directedEdgeGeometry(source, target, 1);
    const zoomedOut = directedEdgeGeometry(source, target, 0.5);

    expect(normal).not.toBeNull();
    expect(zoomedOut).not.toBeNull();
    expect((normal!.tipX - normal!.baseX) * 1).toBeCloseTo(9);
    expect((zoomedOut!.tipX - zoomedOut!.baseX) * 0.5).toBeCloseTo(9);
  });

  it("does not draw an edge when node plates overlap", () => {
    expect(
      directedEdgeGeometry(
        { x: 0, y: 0, width: 40, height: 40 },
        { x: 10, y: 0, width: 40, height: 40 },
        1,
      ),
    ).toBeNull();
  });
});
