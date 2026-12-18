import type { WorkspaceScale } from "@/models/WorkspaceScale";
import { DEFAULT_WORKSPACE_SCALE } from "@/models/WorkspaceScale";

export function mmToPx(mm: number, scale: WorkspaceScale = DEFAULT_WORKSPACE_SCALE): number {
  return mm / Math.max(scale.mmPerPx, 0.01);
}

export function pxToMm(px: number, scale: WorkspaceScale = DEFAULT_WORKSPACE_SCALE): number {
  return px * Math.max(scale.mmPerPx, 0.01);
}

export function distancePx(pointA: { x: number; y: number }, pointB: { x: number; y: number }): number {
  const dx = pointA.x - pointB.x;
  const dy = pointA.y - pointB.y;
  return Math.sqrt(dx * dx + dy * dy);
}

export function distanceMm(
  pointA: { x: number; y: number },
  pointB: { x: number; y: number },
  scale: WorkspaceScale = DEFAULT_WORKSPACE_SCALE
): number {
  return pxToMm(distancePx(pointA, pointB), scale);
}
