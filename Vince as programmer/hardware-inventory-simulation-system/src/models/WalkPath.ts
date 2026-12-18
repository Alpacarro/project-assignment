import type { WorkspacePoint } from "./Wall";

export interface WorkspaceWalkPath {
  id: string;
  points: WorkspacePoint[];
  widthMm: number;
  connectedPathIds?: string[];
}
