export interface EdgePlate {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DirectedEdgeGeometry {
  startX: number;
  startY: number;
  baseX: number;
  baseY: number;
  tipX: number;
  tipY: number;
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  midpointX: number;
  midpointY: number;
}

/**
 * Clip a directed edge to rectangular node plates and size the arrowhead in
 * screen pixels. The returned tip always points at `target`.
 */
export function directedEdgeGeometry(
  source: EdgePlate,
  target: EdgePlate,
  scale: number,
): DirectedEdgeGeometry | null {
  const deltaX = target.x - source.x;
  const deltaY = target.y - source.y;
  const centreDistance = Math.hypot(deltaX, deltaY);
  if (centreDistance < 0.001) return null;

  const unitX = deltaX / centreDistance;
  const unitY = deltaY / centreDistance;
  const plateRadius = (plate: EdgePlate) =>
    Math.min(
      Math.abs(unitX) > 0.0001
        ? plate.width / 2 / Math.abs(unitX)
        : Number.POSITIVE_INFINITY,
      Math.abs(unitY) > 0.0001
        ? plate.height / 2 / Math.abs(unitY)
        : Number.POSITIVE_INFINITY,
    );
  const sourceRadius = plateRadius(source);
  const targetRadius = plateRadius(target);
  const visibleLength = centreDistance - sourceRadius - targetRadius;
  if (visibleLength <= 0) return null;

  const safeScale = Math.max(scale, 0.001);
  const startX = source.x + unitX * sourceRadius;
  const startY = source.y + unitY * sourceRadius;
  const targetBoundaryX = target.x - unitX * targetRadius;
  const targetBoundaryY = target.y - unitY * targetRadius;
  const tipGap = Math.min(2.5 / safeScale, visibleLength * 0.12);
  const tipX = targetBoundaryX - unitX * tipGap;
  const tipY = targetBoundaryY - unitY * tipGap;
  const arrowLength = Math.min(
    9 / safeScale,
    Math.max(0, visibleLength - tipGap) * 0.35,
  );
  const halfWidth = Math.min(3.75 / safeScale, arrowLength * 0.55);
  const baseX = tipX - unitX * arrowLength;
  const baseY = tipY - unitY * arrowLength;
  const perpendicularX = -unitY;
  const perpendicularY = unitX;

  return {
    startX,
    startY,
    baseX,
    baseY,
    tipX,
    tipY,
    leftX: baseX + perpendicularX * halfWidth,
    leftY: baseY + perpendicularY * halfWidth,
    rightX: baseX - perpendicularX * halfWidth,
    rightY: baseY - perpendicularY * halfWidth,
    midpointX: (startX + targetBoundaryX) / 2,
    midpointY: (startY + targetBoundaryY) / 2,
  };
}
